const { shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { cliPathDirs } = require('../providers/cli-paths.cjs');
const { configuredCodexHome, codexDesktopArgs } = require('../providers/codex/profiles.cjs');
const { findClaude, claudeProfileEnv, profileOverrides: claudeProfileOverrides } = require('../providers/claude/client.cjs');
const { antigravityEnvironment, antigravityKeyOverrides, findAntigravity } = require('../providers/antigravity/environment.cjs');

// POSIX shells close the quoted span around an apostrophe. PowerShell doubles it.
function quotedArgument(value, separator) {
  return `'${value.split("'").join(separator)}'`;
}
const shellQuote = value => quotedArgument(value, "'\\''");
const powershellQuote = value => quotedArgument(value, "''");

async function openPowerShellTerminal(script, options) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoExit', '-EncodedCommand', encoded], { ...options, detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
}

function openWindowsTerminal(command, args, options) {
  return openPowerShellTerminal(`& ${[command, ...args].map(powershellQuote).join(' ')}`, options);
}

async function openLinuxTerminal(command, args, options) {
  const terminals = [
    ['xdg-terminal-exec', []], ['x-terminal-emulator', ['-e']],
    ['gnome-terminal', ['--']], ['konsole', ['-e']], ['xfce4-terminal', ['-x']], ['xterm', ['-e']],
  ];
  for (const [terminal, prefix] of terminals) {
    try {
      const child = spawn(terminal, [...prefix, command, ...args], { ...options, detached: true, stdio: 'ignore' });
      await once(child, 'spawn');
      child.unref();
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('Open a terminal to sign in or resume chats with your provider CLI.');
}

function createProviderDesktop({ appDataDir, dataDir, linux, macOS, runFile, windows }, defaultClaudeHome) {
  function claudeEnvironment(home) {
    return { ...claudeProfileEnv(home), PATH: cliPathDirs().join(path.delimiter) };
  }

  function claudeTerminalSetup(home, configDir = home) {
    return `export PATH=${shellQuote(cliPathDirs().join(path.delimiter))}\n`
      + (configDir ? `export CLAUDE_CONFIG_DIR=${shellQuote(configDir)}\n` : 'unset CLAUDE_CONFIG_DIR\n')
      + (home !== defaultClaudeHome ? `unset ${claudeProfileOverrides.join(' ')}\n` : '');
  }

  async function startMacTerminal(file, contents, exclusive = false) {
    const options = { mode: 0o700 };
    if (exclusive) options.flag = 'wx';
    await fs.writeFile(file, contents, options);
    try {
      await runFile('/usr/bin/open', ['-a', 'Terminal', file]);
    } catch (error) {
      // Login owns a temporary directory. A standalone resume file has no other owner.
      if (exclusive) await fs.rm(file, { force: true });
      throw error;
    }
  }

  async function signInInTerminal(provider, command, args, env, setup) {
    const directory = await fs.mkdtemp(path.join(dataDir, `${provider}-login-`));
    const success = path.join(directory, 'succeeded');
    const failure = path.join(directory, 'failed');
    const close = () => fs.rm(directory, { recursive: true, force: true });
    const record = `login_exit_code=$?\nif [ "$login_exit_code" -eq 0 ]; then\n  : > ${shellQuote(success)}\nelse\n  : > ${shellQuote(failure)}\nfi\nexit "$login_exit_code"\n`;
    const login = [command, ...args];
    const options = { cwd: dataDir, env };

    try {
      if (macOS) {
        const script = path.join(directory, `${provider}-login.command`);
        const body = `#!/bin/zsh\n${setup}${login.map(shellQuote).join(' ')}\n${record}`;
        await startMacTerminal(script, body);
      } else if (windows) {
        const script = `& ${login.map(powershellQuote).join(' ')}\n`
          + `if ($? -and $LASTEXITCODE -eq 0) { [IO.File]::WriteAllText(${powershellQuote(success)}, '') }\n`
          + `else { [IO.File]::WriteAllText(${powershellQuote(failure)}, '') }`;
        await openPowerShellTerminal(script, options);
      } else {
        await openLinuxTerminal('/bin/sh', ['-c', `"$@"\n${record}`, `artemio-${provider}-login`, ...login], options);
      }
    } catch (error) {
      await close().catch(() => {});
      throw error;
    }

    return {
      async outcome() {
        const files = await fs.readdir(directory);
        if (files.includes('succeeded')) return 'succeeded';
        if (files.includes('failed')) return 'failed';
      },
      close,
    };
  }

  function signInCodex({ command, env }) {
    const setup = `export CODEX_HOME=${shellQuote(env.CODEX_HOME)}\nexport PATH=${shellQuote(env.PATH)}\n`
      + ['OPENAI_API_KEY', 'CODEX_API_KEY'].filter(key => !Object.hasOwn(env, key)).map(key => `unset ${key}\n`).join('');
    return signInInTerminal('codex', command, ['login'], env, setup);
  }

  function signInClaude(home) {
    const configDir = home === defaultClaudeHome ? process.env.CLAUDE_CONFIG_DIR || '' : home;
    return signInInTerminal('claude', findClaude(), ['auth', 'login'], claudeEnvironment(home), claudeTerminalSetup(home, configDir));
  }

  function signInAntigravity(home) {
    const command = findAntigravity();
    if (!path.isAbsolute(command)) throw new Error('Antigravity CLI was not found. Install it and reconnect.');
    const env = antigravityEnvironment(home);
    const setup = `export AGY_HOME=${shellQuote(env.AGY_HOME)}\nexport PATH=${shellQuote(env.PATH)}\nunset ${antigravityKeyOverrides.join(' ')}\n`;
    return signInInTerminal('antigravity', command, ['acp', '--login', '--gemini-dir', home], env, setup);
  }

  async function openCodexThread(thread, { home, profile, otherProfileRunning }) {
    const url = `codex://threads/${thread}`;
    const defaultHome = configuredCodexHome({});
    if (!macOS || (home === defaultHome && !otherProfileRunning && (!profile.desktopData || profile.desktopData === path.join(appDataDir, 'Codex')))) {
      await shell.openExternal(url);
      return;
    }
    const args = codexDesktopArgs(profile, url, appDataDir);
    if (!args) throw new Error('Codex Desktop is unavailable.');
    await runFile('/usr/bin/open', args);
  }

  async function openClaudeThread(thread, { home, folder }) {
    const cwd = typeof folder === 'string' && path.isAbsolute(folder) && (await fs.stat(folder).catch(() => null))?.isDirectory()
      ? folder : path.join(dataDir, 'workspace');
    const command = findClaude();
    const env = claudeEnvironment(home);
    const options = { cwd, env, timeout: 10000, windowsHide: true };
    if (linux) {
      await openLinuxTerminal(command, ['--resume', thread], { cwd, env });
      return 'terminal';
    }
    const { stdout } = await runFile(command, ['--help'], options);
    if (/^\s*--desktop\b/m.test(stdout)) {
      await runFile(command, ['--desktop', '--resume', thread], options);
      return;
    }
    if (windows) {
      await openWindowsTerminal(command, ['--resume', thread], { cwd, env });
      return 'terminal';
    }

    const script = path.join(dataDir, `claude-resume-${randomUUID()}.command`);
    const body = `#!/bin/zsh\n/bin/rm -f -- "$0"\n${claudeTerminalSetup(home)}`
      + `cd -- ${shellQuote(cwd)} || exit 1\nexec ${shellQuote(command)} --resume ${shellQuote(thread)}\n`;
    await startMacTerminal(script, body, true);
    return 'terminal';
  }

  async function openProviderApp(provider, profile) {
    if (!macOS) {
      await shell.openExternal(`${provider}://`);
      return;
    }
    const bundle = {
      codex: 'com.openai.codex',
      claude: 'com.anthropic.claudefordesktop',
      antigravity: 'com.google.antigravity',
    }[provider];
    const args = (provider === 'codex' && profile && codexDesktopArgs(profile, undefined, appDataDir))
      || ['-b', bundle];
    await runFile('/usr/bin/open', args);
  }

  return { signInCodex, signInClaude, signInAntigravity, openCodexThread, openClaudeThread, openProviderApp };
}

module.exports = { createProviderDesktop };
