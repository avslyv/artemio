const { execFileSync, spawnSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');

const platforms = {
  macos: [
    { target: 'darwin-arm64', runner: 'macos-15', arch: 'arm64' },
  ],
  windows: [
    { target: 'windows-x64-setup', runner: 'windows-2025', arch: 'x64' },
    { target: 'windows-x64', runner: 'windows-2025', arch: 'x64' },
    { target: 'windows-arm64', runner: 'windows-2025', arch: 'arm64' },
  ],
  linux: [
    { target: 'linux-x64', runner: 'ubuntu-24.04', arch: 'x64' },
    { target: 'linux-arm64', runner: 'ubuntu-24.04', arch: 'arm64' },
  ],
};

// A change to a shared build input (including either version manifest) invalidates every platform.
// Only explicitly platform-specific changes may leave the other packages reusable.
function affects(platform, file) {
  if (/^(docs|tests)\//.test(file) || ['.github/workflows/release.yml', '.github/workflows/test.yml',
    'scripts/release-plan.cjs', 'README.md', 'README.ru.md'].includes(file)) return false;
  if (/^(native|licenses)\/windows\//.test(file) ||
    ['scripts/build-windows.cjs', 'scripts/windows-installer.nsi'].includes(file)) return platform === 'windows';
  if (file === 'scripts/build-linux.cjs') return platform === 'linux';
  if (/^(native|licenses)\/macos\/|^scripts\/signing\//.test(file) ||
    ['requirements.lock', 'scripts/build.cjs', 'scripts/bundle-python.py', 'scripts/check-bundle-paths.py',
      'scripts/compile-capture.cjs', 'scripts/macos-install.cjs', 'scripts/signing.cjs'].includes(file)) return platform === 'macos';
  return true;
}

function changesSince(sha) {
  if (!/^[a-f0-9]{40}$/.test(sha) ||
      spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD']).status !== 0) return null;
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', sha, 'HEAD', '--'],
    { encoding: 'utf8' }).split('\0').filter(Boolean);
}

function plan(env, api, changes = changesSince) {
  const names = Object.keys(platforms);
  const selected = names.filter(name => env.GITHUB_EVENT_NAME === 'push' || env['BUILD_' + name.toUpperCase()] === 'true');
  if (!selected.length) throw new Error('Select at least one platform to build.');
  const include = selected.flatMap(name => platforms[name]);
  // One new build must supply the public source ZIP even if the macOS binary is reused.
  if (!selected.includes('macos')) include[0] = { ...include[0], packageSource: true };
  const pending = new Set(names.filter(name => !selected.includes(name)));
  const reuse = {};
  if (!pending.size) return { include, reuse };
  if (env.GITHUB_REF_TYPE !== 'branch') throw new Error('Select a branch or build all platforms for a tag.');

  // A failed run can still contain complete, valid packages for other platforms.
  const query = new URLSearchParams({
    branch: env.GITHUB_REF_NAME, event: 'workflow_dispatch', status: 'completed', per_page: '100',
  });
  const { workflow_runs: runs } = api(`workflows/release.yml/runs?${query}`);
  for (const run of runs.sort((a, b) => b.run_number - a.run_number)) {
    if (run.run_number >= Number(env.GITHUB_RUN_NUMBER) || run.event !== 'workflow_dispatch' ||
        run.status !== 'completed' || run.head_branch !== env.GITHUB_REF_NAME ||
        String(run.head_repository?.id) !== env.GITHUB_REPOSITORY_ID) continue;

    const files = changes(run.head_sha);
    if (!files) continue;
    const compatible = [...pending].filter(name => !files.some(file => affects(name, file)));
    if (!compatible.length) continue;
    const { artifacts } = api(`runs/${run.id}/artifacts?per_page=100`);
    for (const name of compatible) {
      // Keep every architecture of a platform together. Pin IDs so a rerun can't substitute a different artifact.
      const ids = platforms[name].map(({ target }) => artifacts.find(item =>
        item.name === 'desktop-' + target && !item.expired && item.size_in_bytes > 0)?.id);
      if (!ids.every(Number.isSafeInteger)) continue;
      reuse[name] = { run: run.id, ids: ids.join(','), sha: run.head_sha };
      pending.delete(name);
    }
    if (!pending.size) return { include, reuse };
  }
  throw new Error(`No complete, unexpired, compatible build for ${[...pending].join(', ')} on this branch. ` +
    'Select those platforms in Run workflow and try again.');
}

function main(env) {
  const api = endpoint => JSON.parse(execFileSync('gh', ['api', `repos/${env.GITHUB_REPOSITORY}/actions/${endpoint}`],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
  const { include, reuse } = plan(env, api);
  appendFileSync(env.GITHUB_OUTPUT, `matrix=${JSON.stringify({ include })}\nreuse=${JSON.stringify(reuse)}\n`);
  const summary = [`Building from \`${env.GITHUB_SHA}\` — ${include.map(job => job.target).join(', ')}`];
  for (const [name, { run, sha }] of Object.entries(reuse)) {
    const link = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${run}`;
    summary.push(`Reusing ${name} from [run ${run}](${link}) at \`${sha}\``);
  }
  appendFileSync(env.GITHUB_STEP_SUMMARY, summary.join('\n\n') + '\n');
}

if (require.main === module) {
  try { main(process.env); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { plan };
