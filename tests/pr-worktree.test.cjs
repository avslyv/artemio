const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { realpath, readFile, writeFile, access } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const testDirectory = require('./helpers/test-directory.cjs');
const { prepareWorktree, pullRequest } = require('../scripts/pr-worktree.cjs');

test('make pr accepts one PR number and rejects extra build targets', { skip: process.platform === 'win32' }, () => {
  // Print the argument passed to the script without contacting GitHub.
  const make = (...args) => execFileSync('make', ['-s', ...args, "NODE=node -e 'console.log(process.env.PR)'"], {
    cwd: join(__dirname, '..'), encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, PR: undefined, MAKEFLAGS: undefined },
  }).trim();
  assert.equal(make('pr', '123'), '123');
  assert.equal(make('pr', 'PR=123'), '123');
  for (const args of [[], ['0'], ['12x'], ['install'], ['123', 'install'], ['123', 'PR=456']]) {
    assert.throws(() => make('-n', 'pr', ...args), /Usage: make pr 123/);
  }
});

async function fixture(t) {
  const root = await realpath(await testDirectory(t, 'pr-worktree'));
  const checkout = join(root, 'my project');
  const fork = join(root, 'author');
  // Exercise real Git worktrees and refspecs without contacting any remote service.
  const env = { ...process.env, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig') };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  for (const dir of [checkout, fork]) {
    git(root, 'init', '-b', 'main', dir);
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.org');
    git(dir, 'commit', '--allow-empty', '-m', 'Initial ' + dir);
  }
  git(checkout, 'remote', 'add', 'origin', 'https://github.com/example/project.git');
  git(checkout, 'config', 'url.' + pathToFileURL(fork).href + '.insteadOf', 'https://github.com/author/fork.git');
  const getPR = (repo, number) => {
    assert.equal(repo, 'example/project');
    assert.equal(number, '23');
    return { number: 23, state: 'open', head: { repo: { full_name: 'author/fork' }, ref: 'main', sha: git(fork, 'rev-parse', 'HEAD') },
      maintainer_can_modify: true };
  };
  return { checkout, fork, git, getPR, env };
}

test('PR worktree tracks the fork even for a main-to-main PR and reuses local review work', async t => {
  const { checkout, fork, git, getPR, env } = await fixture(t);
  const run = cwd => prepareWorktree('23', { cwd, getPR, env });
  const original = git(checkout, 'rev-parse', 'HEAD');
  const { directory, local } = await run(checkout);
  assert.equal(directory, checkout + '-pr-23');
  assert.equal(local, 'pr-23');
  assert.equal(git(directory, 'rev-parse', 'HEAD'), git(fork, 'rev-parse', 'HEAD'));
  assert.equal(git(directory, 'rev-parse', '--symbolic-full-name', '@{upstream}'), 'refs/remotes/pr-23/main');
  assert.equal(git(directory, 'rev-parse', '--symbolic-full-name', '@{push}'), 'refs/remotes/pr-23/main');
  git(fork, 'commit', '--allow-empty', '-m', 'Author update');
  git(directory, 'pull');
  assert.equal(git(directory, 'rev-parse', 'HEAD'), git(fork, 'rev-parse', 'HEAD'));
  git(directory, 'commit', '--allow-empty', '-m', 'Local review');
  const review = git(directory, 'rev-parse', 'HEAD');
  await writeFile(join(directory, 'draft'), 'keep');
  git(fork, 'commit', '--allow-empty', '-m', 'Another update');
  assert.equal((await run(directory)).directory, directory);
  assert.equal(git(directory, 'rev-parse', 'HEAD'), review);
  assert.equal(await readFile(join(directory, 'draft'), 'utf8'), 'keep');
  assert.equal(git(directory, 'rev-parse', '@{upstream}'), git(fork, 'rev-parse', 'HEAD'));
  git(directory, 'pull');
  assert.match(git(directory, 'push', '--dry-run', '--porcelain'), /refs\/heads\/pr-23:refs\/heads\/main/);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), original);
  assert.equal(git(fork, 'log', '-1', '--format=%s'), 'Another update');
});

test('PR worktree rejects invalid numbers, missing forks and occupied paths without changing remotes', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  await assert.rejects(prepareWorktree('0', { cwd: checkout, getPR: assert.fail, env }), /Usage/);
  await assert.rejects(prepareWorktree('23', { cwd: checkout, getPR: () => ({ number: 23, state: 'open', head: { repo: null } }), env }), /source branch/);
  await writeFile(checkout + '-pr-23', 'unrelated');
  await assert.rejects(prepareWorktree('23', { cwd: checkout, getPR, env }), /Cannot reuse/);
  assert.equal(await readFile(checkout + '-pr-23', 'utf8'), 'unrelated');
  assert.equal(git(checkout, 'remote'), 'origin');
});

test('existing worktrees keep their author remote and refuse a different push destination', async t => {
  const { checkout, fork, git, getPR, env } = await fixture(t);
  const directory = checkout + '-pr-23';
  git(fork, 'branch', 'feat/audio');
  git(checkout, 'remote', 'add', '-t', 'feat/audio', 'author', 'https://github.com/author/fork.git');
  git(checkout, 'fetch', 'author');
  git(checkout, 'worktree', 'add', '-b', 'feat/audio', '--track', directory, 'author/feat/audio');
  const pr = getPR('example/project', '23');
  pr.head.ref = 'feat/audio';
  pr.maintainer_can_modify = false;
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR: () => pr });
  const result = await run();
  assert.equal(result.local, 'feat/audio');
  assert.equal(result.restricted, true);
  assert.equal(git(checkout, 'remote'), 'author\norigin');
  git(checkout, 'config', 'remote.author.pushurl', 'https://github.com/other/project.git');
  await assert.rejects(run(), /does not track/);
  assert.equal(git(checkout, 'config', 'remote.author.pushurl'), 'https://github.com/other/project.git');
});

test('PR worktrees can be recreated after removal without losing unpublished commits', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const run = () => prepareWorktree('23', { cwd: checkout, getPR, env });
  const { directory } = await run();
  git(directory, 'commit', '--allow-empty', '-m', 'Keep this review');
  const review = git(directory, 'rev-parse', 'HEAD');
  git(checkout, 'worktree', 'remove', directory);
  await run();
  assert.equal(git(directory, 'rev-parse', 'HEAD'), review);
});

test('GitHub errors distinguish absent or private PRs, denied access, throttling and outages', async t => {
  const env = { PATH: await testDirectory(t, 'no-gh') };
  const lookup = () => pullRequest('example/project', '23', env);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  for (const [status, message] of [
    [404, /#23.*not found.*access/i], [401, /gh auth/i], [403, /access denied/i],
    [429, /rate limit/i], [503, /unavailable/i],
  ]) {
    fetch.mock.mockImplementation(async () => new Response('{}', { status }));
    await assert.rejects(lookup(), message);
  }
  fetch.mock.mockImplementation(async () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }));
  await assert.rejects(lookup(), /rate limit/i);
  fetch.mock.mockImplementation(async () => new Response('<html>bad gateway</html>'));
  await assert.rejects(lookup(), /invalid response/i);
  fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
  await assert.rejects(lookup(), /reach GitHub/i);
});

function snapshot(git, checkout) {
  return [
    git(checkout, 'config', '--local', '--list'),
    git(checkout, 'for-each-ref', '--format=%(refname) %(objectname)'),
    git(checkout, 'worktree', 'list', '--porcelain'),
  ];
}

test('closed, merged and malformed PRs fail before touching Git even when the branch exists', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const before = snapshot(git, checkout);
  const open = getPR('example/project', '23');
  for (const [changes, message] of [
    [{ state: 'closed', merged: false }, /#23.*closed without merging/i],
    [{ state: 'closed', merged: true, head: null }, /#23.*already merged/i],
    [{ state: 'closed', merged_at: '2026-01-01T00:00:00Z' }, /already merged/i],
    [{ state: 'unknown' }, /invalid response/i],
    [{ number: 24 }, /invalid response/i],
    [{ head: { ...open.head, ref: '../bad' } }, /invalid source branch/i],
    [{ head: { ...open.head, sha: 'HEAD' } }, /invalid.*commit/i],
  ]) {
    await assert.rejects(prepareWorktree('23', { cwd: checkout, env, getPR: () => ({ ...open, ...changes }) }), message);
    assert.deepEqual(snapshot(git, checkout), before);
    await assert.rejects(access(checkout + '-pr-23'), { code: 'ENOENT' });
  }
});

test('open drafts work, and closing a PR preserves its existing worktree, edits and commits', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const pr = { ...getPR('example/project', '23'), draft: true };
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR: () => pr });
  const { directory } = await run();
  git(directory, 'commit', '--allow-empty', '-m', 'Private review');
  await writeFile(join(directory, 'notes'), 'keep me');
  const before = snapshot(git, checkout);
  pr.state = 'closed';
  pr.head = null;
  await assert.rejects(run(), /closed without merging/i);
  assert.deepEqual(snapshot(git, checkout), before);
  assert.equal(await readFile(join(directory, 'notes'), 'utf8'), 'keep me');
});

test('a deleted or moving branch leaves no partial setup and can be retried', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const before = snapshot(git, checkout);
  const pr = getPR('example/project', '23');
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR: () => pr });
  pr.head.ref = 'deleted';
  await assert.rejects(run(), /branch.*deleted/i);
  assert.deepEqual(snapshot(git, checkout), before);
  pr.head.ref = 'main';
  pr.head.sha = 'a'.repeat(40);
  await assert.rejects(run(), /changed.*retry/i);
  assert.deepEqual(snapshot(git, checkout), before);
  pr.head = getPR('example/project', '23').head;
  assert.equal((await run()).local, 'pr-23');
});

test('checkout failure rolls back only the remote and branch created by this invocation', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR });
  // Prevent Git from registering a linked worktree after fetching and setting up tracking.
  const blocker = join(checkout, '.git/worktrees');
  await writeFile(blocker, 'unrelated file');
  const before = snapshot(git, checkout);
  await assert.rejects(run(), /worktree/i);
  assert.deepEqual(snapshot(git, checkout), before);
  assert.equal(await readFile(blocker, 'utf8'), 'unrelated file');
  await assert.rejects(access(checkout + '-pr-23'), { code: 'ENOENT' });
});

test('a replaced fork branch does not advance tracking when GitHub reports a different head', async t => {
  const { checkout, fork, git, getPR, env } = await fixture(t);
  const pr = getPR('example/project', '23');
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR: () => pr });
  await run();
  const before = snapshot(git, checkout);
  git(fork, 'commit', '--allow-empty', '-m', 'Concurrent update');
  await assert.rejects(run(), /changed.*retry/i);
  assert.deepEqual(snapshot(git, checkout), before);
});

test('the GitHub CLI access error is preserved without an unauthenticated retry', { skip: process.platform === 'win32' }, async t => {
  const bin = await testDirectory(t, 'github-cli');
  await writeFile(join(bin, 'gh'), '#!/bin/sh\necho "gh: Forbidden (HTTP 403)" >&2\nexit 1\n', { mode: 0o755 });
  const fetch = t.mock.method(globalThis, 'fetch', assert.fail);
  await assert.rejects(pullRequest('example/project', '23', { PATH: bin }), /403.*access denied/i);
  assert.equal(fetch.mock.callCount(), 0);
});

test('PR setup respects occupied branches, remote names and detached worktrees', async t => {
  const { checkout, git, getPR, env } = await fixture(t);
  const run = () => prepareWorktree('23', { cwd: checkout, env, getPR });
  git(checkout, 'remote', 'add', 'pr-23', 'https://github.com/other/project.git');
  const before = snapshot(git, checkout);
  await assert.rejects(run(), /Cannot reuse pr-23/);
  assert.deepEqual(snapshot(git, checkout), before);
  git(checkout, 'remote', 'remove', 'pr-23');
  git(checkout, 'switch', '-c', 'pr-23');
  await assert.rejects(run(), /already checked out/);
  git(checkout, 'switch', 'main');
  await assert.rejects(run(), /does not track/);
  git(checkout, 'worktree', 'add', '--detach', checkout + '-pr-23', 'HEAD');
  await assert.rejects(run(), /Detached HEAD/);
  assert.equal(git(checkout, 'remote'), 'origin');
});
