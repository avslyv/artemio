const fs = require('node:fs/promises');
const path = require('node:path');
const { canonicalHome } = require('../providers/cli-paths.cjs');
const { linkedChatProvider } = require('../providers/chat-routing.cjs');
const { configuredCodexHome, discoverCodexProfiles, chooseCodexProfile } = require('../providers/codex/profiles.cjs');
const { discoverClaudeProfiles, chooseClaudeHome } = require('../providers/claude/profiles.cjs');
const { configuredClaudeHome } = require('../providers/claude/client.cjs');
const { antigravityHome } = require('../providers/antigravity/environment.cjs');

function createProviderProfiles({ captureBinary, activeSession, preferences, connectedClaudeHome, onChange }) {
  const discovery = {
    codexProfiles: [], refreshingCodexProfiles: undefined,
    claudeProfiles: [], refreshingClaudeProfiles: undefined,
    antigravityProfiles: [], refreshingAntigravityProfiles: undefined,
  };
  const legacyCodexHome = configuredCodexHome({ CODEX_HOME: process.env.CODEX_HOME });
  const defaultClaudeHome = configuredClaudeHome();
  const defaultAntigravityHome = antigravityHome();

  function pinnedCodexHome(session = activeSession()) {
    const route = session?.providerState?.codex;
    return session?.codexTarget?.home || route?.home
      || (session?.codexTarget || session?.threadId || route?.threadId ? legacyCodexHome : '');
  }

  function pinnedClaudeHome(session = activeSession()) {
    const route = session?.providerState?.claude;
    return session?.claudeTarget?.home || route?.home || (session?.claudeTarget || route?.threadId ? defaultClaudeHome : '');
  }

  function pinnedProfileHome(provider, session = activeSession()) {
    if (provider === 'codex') return pinnedCodexHome(session);
    if (provider === 'claude') return pinnedClaudeHome(session);
    if (provider === 'antigravity') return session?.antigravityTarget?.home || session?.providerState?.antigravity?.home;
  }

  function profileChoice(provider, session = activeSession()) {
    const pinned = pinnedProfileHome(provider, session);
    return linkedChatProvider(session) === provider
      ? pinned : session?.profileChoices?.[provider] ?? (pinned || preferences()[`${provider}ProfileHome`]);
  }

  const selectedClaudeHome = () => profileChoice('claude') || chooseClaudeHome(discovery.claudeProfiles, defaultClaudeHome);

  function refreshCodexProfiles() {
    if (!discovery.refreshingCodexProfiles) {
      const homes = [...preferences().codexProfiles, preferences().codexProfileHome, pinnedCodexHome(), profileChoice('codex')];
      discovery.refreshingCodexProfiles = discoverCodexProfiles(captureBinary, process.env, homes).then(profiles => { discovery.codexProfiles = profiles; })
        .finally(() => { discovery.refreshingCodexProfiles = null; onChange(); });
      onChange();
    }
    return discovery.refreshingCodexProfiles;
  }

  async function selectedCodexProfile() {
    await refreshCodexProfiles();
    const home = profileChoice('codex');
    const profile = chooseCodexProfile(discovery.codexProfiles, home, process.env);
    if (home && !profile.available && home !== legacyCodexHome) throw new Error('The selected Codex profile folder is unavailable.');
    return profile;
  }

  function refreshClaudeProfiles() {
    if (!discovery.refreshingClaudeProfiles) {
      const homes = [...preferences().claudeProfiles, preferences().claudeProfileHome, pinnedClaudeHome(), profileChoice('claude'), connectedClaudeHome()];
      discovery.refreshingClaudeProfiles = discoverClaudeProfiles(captureBinary, defaultClaudeHome, homes)
        .then(profiles => { discovery.claudeProfiles = profiles; })
        .finally(() => { discovery.refreshingClaudeProfiles = null; onChange(); });
      onChange();
    }
    return discovery.refreshingClaudeProfiles;
  }

  async function selectedClaudeProfile() {
    await refreshClaudeProfiles();
    const home = selectedClaudeHome();
    if (home!==defaultClaudeHome && !(await fs.stat(home).catch(()=>null))?.isDirectory()) {
      throw new Error('The selected Claude profile folder is unavailable.');
    }
    return home;
  }

  function refreshAntigravityProfiles() {
    if (!discovery.refreshingAntigravityProfiles) {
      const homes = new Set([defaultAntigravityHome, ...preferences().antigravityProfiles, profileChoice('antigravity')].filter(Boolean));
      discovery.refreshingAntigravityProfiles = Promise.all([...homes].map(async home => ({ home, name: path.basename(home),
        available: home === defaultAntigravityHome || !!(await fs.stat(home).catch(() => null))?.isDirectory() })))
        .then(profiles => { discovery.antigravityProfiles = profiles; })
        .finally(() => { discovery.refreshingAntigravityProfiles = null; onChange(); });
    }
    return discovery.refreshingAntigravityProfiles;
  }

  async function selectedAntigravityProfile() {
    const home = profileChoice('antigravity') || defaultAntigravityHome;
    await refreshAntigravityProfiles();
    if (!discovery.antigravityProfiles.find(profile => profile.home === home)?.available) {
      throw new Error('The selected Antigravity profile folder is unavailable.');
    }
    return home;
  }

  async function connectionCandidates(provider) {
    if (provider === 'antigravity') return [await selectedAntigravityProfile()];
    const primary = provider === 'codex' ? await selectedCodexProfile() : await selectedClaudeProfile();
    const automatic = !profileChoice(provider);
    let alternatives = [];
    if (provider === 'codex' && automatic && !canonicalHome(process.env.ARTEMIO_CODEX_HOME)) {
      alternatives = discovery.codexProfiles.filter(p => p.home !== primary.home && p.available && !p.disabled
        && (p.running || p.switcherActive || p.home === legacyCodexHome));
    } else if (provider === 'claude' && automatic && !process.env.CLAUDE_CONFIG_DIR) {
      alternatives = [...new Set([defaultClaudeHome, ...discovery.claudeProfiles.filter(p => p.available && p.running).map(p => p.home)])]
        .filter(home => home !== primary);
    }
    return [primary, ...alternatives];
  }

  function automaticHome(provider) {
    if (provider === 'antigravity') return defaultAntigravityHome;
    return provider === 'codex' ? chooseCodexProfile(discovery.codexProfiles).home : selectedClaudeHome();
  }

  async function codexDesktopProfile(session) {
    await refreshCodexProfiles();
    const home = pinnedCodexHome(session);
    const profile = chooseCodexProfile(discovery.codexProfiles, home);
    const otherProfileRunning = discovery.codexProfiles.some(entry => entry.running && entry.home !== home);
    return { home, profile, otherProfileRunning };
  }

  function profileSnapshot(session) {
    const rememberedHome = profileChoice('codex', session);
    const choices = discovery.codexProfiles.filter(profile => !profile.disabled || profile.running || profile.home === rememberedHome);
    return {
      codexProfiles: choices.map(({ home, name, running, available }) => ({ home, name, running: !!running, available })),
      codexProfilePinned: pinnedCodexHome(session),
      codexProfileChoice: rememberedHome,
      refreshingCodexProfiles: !!discovery.refreshingCodexProfiles,
      claudeProfiles: discovery.claudeProfiles,
      refreshingClaudeProfiles: !!discovery.refreshingClaudeProfiles,
      claudeProfilePinned: pinnedClaudeHome(session),
      defaultClaudeHome,
      claudeProfileChoice: profileChoice('claude', session),
      antigravityProfiles: discovery.antigravityProfiles,
      refreshingAntigravityProfiles: !!discovery.refreshingAntigravityProfiles,
      antigravityProfilePinned: pinnedProfileHome('antigravity', session),
      antigravityProfileChoice: profileChoice('antigravity', session),
      defaultAntigravityHome,
    };
  }

  return {
    pinnedCodexHome, pinnedClaudeHome, profileChoice, defaultClaudeHome, legacyCodexHome,
    selectedCodexProfile, selectedClaudeProfile, selectedClaudeHome, refreshCodexProfiles,
    refreshClaudeProfiles, refreshAntigravityProfiles, selectedAntigravityProfile, pinnedProfileHome,
    connectionCandidates, automaticHome, codexDesktopProfile, profileSnapshot,
  };
}

module.exports = { createProviderProfiles };
