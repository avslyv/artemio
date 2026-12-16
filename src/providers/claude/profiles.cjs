const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { canonicalHome } = require('../cli-paths.cjs');

const runFile = promisify(execFile);

async function discoverClaudeProfiles(helper, defaultHome, rememberedHomes) {
  let instances = [];
  if (process.platform === 'darwin' && helper) {
    try {
      const { stdout } = await runFile(helper, ['--claude-instances'], { timeout: 2500, maxBuffer: 64 * 1024 });
      instances = JSON.parse(stdout).instances;
    } catch { /* The default and manually selected profiles are still usable. */ }
  }
  const runningHomes = new Set((Array.isArray(instances) ? instances : [])
    .map(instance => canonicalHome(instance?.home)).filter(Boolean));
  const homes = new Set([defaultHome, ...[...runningHomes].sort(), ...rememberedHomes.map(canonicalHome)].filter(Boolean));
  return Promise.all([...homes].map(async home => ({
    home,
    name: path.basename(home) || home,
    running: runningHomes.has(home),
    available: (await fs.stat(home).catch(() => null))?.isDirectory() === true,
  })));
}

function chooseClaudeHome(profiles, defaultHome) {
  const running = profiles.filter(profile => profile.running && profile.available);
  return running.find(profile => profile.home === defaultHome)?.home || running[0]?.home || defaultHome;
}

module.exports = { discoverClaudeProfiles, chooseClaudeHome };
