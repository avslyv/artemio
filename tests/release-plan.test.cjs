const test = require('node:test');
const assert = require('node:assert/strict');
const { plan } = require('../scripts/release-plan.cjs');

const manual = {
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main',
  GITHUB_REPOSITORY_ID: '99', GITHUB_RUN_NUMBER: '4',
};
const windowsOnly = { ...manual, BUILD_WINDOWS: 'true' };
const run = {
  id: 30, run_number: 3, event: 'workflow_dispatch', status: 'completed', conclusion: 'failure',
  head_branch: 'main', head_repository: { id: 99 }, head_sha: 'a'.repeat(40),
};
const targets = {
  macos: ['darwin-arm64'],
  windows: ['windows-x64-setup', 'windows-x64', 'windows-arm64'],
  linux: ['linux-x64', 'linux-arm64'],
};
const artifacts = Object.values(targets).flat().map((target, i) => ({
  id: i + 1, name: 'desktop-' + target, expired: false, size_in_bytes: 100,
}));

function api(runs = [run], files = { 30: artifacts }) {
  return endpoint => {
    if (endpoint.startsWith('workflows/release.yml/runs?')) {
      const query = new URLSearchParams(endpoint.split('?')[1]);
      assert.equal(query.get('branch'), 'main');
      assert.equal(query.get('event'), 'workflow_dispatch');
      assert.equal(query.get('status'), 'completed');
      return { workflow_runs: [...runs] };
    }
    const [, id] = /^runs\/(\d+)\/artifacts\?per_page=100$/.exec(endpoint);
    assert.ok(files[id], 'must not query artifacts for an ineligible run');
    return { artifacts: files[id] };
  };
}

test('tags and full builds need no previous run, empty selections fail before checkout of build jobs', () => {
  const full = { ...windowsOnly, BUILD_LINUX: 'true', BUILD_MACOS: 'true' };
  for (const env of [full, { GITHUB_EVENT_NAME: 'push' }]) {
    const { include, reuse } = plan(env, assert.fail);
    assert.deepEqual(include.map(job => job.target), Object.values(targets).flat());
    assert.deepEqual(reuse, {});
  }
  assert.throws(() => plan(manual, assert.fail), /at least one platform/);
  assert.throws(() => plan({ ...windowsOnly, GITHUB_REF_TYPE: 'tag' }, assert.fail), /Select a branch/);
});

test('each selection builds only the requested platforms and supplies current source exactly once', () => {
  const names = Object.keys(targets);
  for (let mask = 1; mask < 8; mask++) {
    const env = { ...manual };
    const selected = names.filter((_, i) => mask & (1 << i));
    for (const name of names) env['BUILD_' + name.toUpperCase()] = String(selected.includes(name));
    const { include, reuse } = plan(env, api(), () => []);
    assert.deepEqual(include.map(job => job.target), selected.flatMap(name => targets[name]));
    assert.equal(include.filter(job => job.packageSource || job.target === 'darwin-arm64').length, 1);
    assert.deepEqual(Object.keys(reuse), names.filter(name => !selected.includes(name)));
  }
});

test('Windows packaging fixes can reuse macOS and Linux from a failed run', () => {
  const changes = ['scripts/build-windows.cjs', 'tests/release-packaging.test.cjs', 'scripts/release-plan.cjs',
    '.github/workflows/release.yml', 'docs/releases.md', 'docs/releases-ru.md'];
  const { reuse } = plan(windowsOnly, api([run], { 30: artifacts.filter(a => a.id !== 3 && a.id !== 4) }), () => changes);
  assert.deepEqual(reuse, {
    macos: { run: 30, ids: '1', sha: run.head_sha },
    linux: { run: 30, ids: '5,6', sha: run.head_sha },
  });
});

test('only complete platform sets are reused, newest first, without mixing architectures', () => {
  const older = { ...run, run_number: 2, id: 20 };
  const recent = artifacts.map(a => ({ ...a, expired: a.id === 5 }));
  const previous = artifacts.map(a => ({ ...a, id: a.id + 10 }));
  const { reuse } = plan(windowsOnly, api([older, run], { 30: recent, 20: previous }), () => []);
  assert.equal(reuse.macos.run, 30);
  assert.equal(reuse.linux.run, 20);
  assert.equal(reuse.linux.ids, '15,16');
  for (const invalid of [{ size_in_bytes: 0 }, { expired: true }, { name: 'unrelated' }]) {
    const incomplete = artifacts.map(a => a.id === 5 ? { ...a, ...invalid } : a);
    assert.throws(() => plan(windowsOnly, api([run], { 30: incomplete }), () => []), /compatible build for linux/);
  }
});

test('reject unrelated runs, divergent history, shared changes and stale platform inputs', () => {
  for (const wrong of [{ head_branch: 'dev' }, { head_repository: { id: 100 } }, { event: 'pull_request' },
    { run_number: 4 }, { status: 'in_progress' }]) {
    assert.throws(() => plan(windowsOnly, api([{ ...run, ...wrong }], {}), assert.fail), /compatible build/);
  }
  for (const diff of [null, ['package.json'], ['package-lock.json'], ['src/main.cjs'], ['scripts/package-source.cjs']]) {
    assert.throws(() => plan(windowsOnly, api([run], {}), () => diff), /compatible build for macos, linux/);
  }
  assert.throws(() => plan(windowsOnly, api(), () => ['native/macos/Entry.swift']), /compatible build for macos on/);
  assert.throws(() => plan(windowsOnly, api(), () => ['scripts/build-linux.cjs']), /compatible build for linux on/);
  assert.throws(() => plan({ ...manual, BUILD_LINUX: 'true' }, api(), () => ['scripts/build-windows.cjs']),
    /compatible build for windows on/);
});
