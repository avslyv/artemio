const { execFileSync, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');

const repository = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/;

function githubRemote(url) {
  const match = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)(.+?)\/?$/i.exec(url);
  const name = match?.[2].replace(/\.git$/i, '');
  if (!name || !repository.test(name)) throw new Error('Expected a GitHub HTTPS or SSH remote. Check git remote -v.');
  return { prefix: match[1], name };
}

function apiError(label, status, limited) {
  let message;
  if (status === 404) message = 'Pull request not found or you lack access. Check the number and gh auth status.';
  else if (status === 401) message = 'GitHub authentication failed. Run gh auth status.';
  else if (status === 429 || (status === 403 && limited)) message = 'GitHub API rate limit reached. Try again later.';
  else if (status === 403) message = 'Access denied. Check your GitHub permissions and gh auth status.';
  else if (status >= 500) message = 'GitHub is temporarily unavailable. Try again later.';
  else message = 'Cannot read this pull request.';
  return new Error(`${label} (HTTP ${status}): ${message}`);
}

async function pullRequest(name, number, env = process.env) {
  const endpoint = `repos/${name}/pulls/${number}`;
  const label = `${name}#${number}`;
  const gh = spawnSync('gh', ['api', '--hostname', 'github.com', endpoint], {
    env, encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024,
  });
  if (gh.status === 0) {
    try { return JSON.parse(gh.stdout); } catch { throw new Error(`${label}: Invalid response from gh api.`); }
  }
  // Keep the authenticated error. An anonymous retry could turn it into a misleading 404.
  const status = gh.stderr?.match(/\bHTTP (\d{3})\b/);
  if (status) throw apiError(label, Number(status[1]), /rate limit/i.test(gh.stderr));

  // Public projects also work without the GitHub CLI or a local login.
  const request = () => fetch('https://api.github.com/' + endpoint, {
    headers: { 'User-Agent': 'artemio-pr-worktree' }, signal: AbortSignal.timeout(20000),
  });
  let response;
  try { response = await request().catch(request); } catch {
    throw new Error(`${label}: Cannot reach GitHub. Check your network connection and retry.`);
  }
  if (!response.ok) {
    const limited = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') ||
      (response.status === 403 && /rate limit/i.test(await response.text()));
    throw apiError(label, response.status, limited);
  }
  try { return await response.json(); } catch { throw new Error(`${label}: Invalid response from GitHub.`); }
}

function checkPR(pr, number, git) {
  const label = 'PR #' + number;
  if (String(pr?.number) !== number || !['open', 'closed'].includes(pr.state)) {
    throw new Error(`${label}: Invalid response from GitHub.`);
  }
  if (pr.merged || pr.merged_at) throw new Error(`${label} is already merged.`);
  if (pr.state === 'closed') throw new Error(`${label} was closed without merging. Reopen it before continuing.`);
  const { repo, ref, sha } = pr.head || {};
  if (typeof repo?.full_name !== 'string' || !repository.test(repo.full_name) || typeof ref !== 'string' || !ref) {
    throw new Error(`${label} has no accessible source branch. Check that the fork still exists.`);
  }
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${label}: Invalid source commit from GitHub.`);
  if (ref === 'HEAD' || ref.startsWith('-')) throw new Error(`${label}: Invalid source branch from GitHub.`);
  try { git('check-ref-format', 'refs/heads/' + ref); } catch {
    throw new Error(`${label}: Invalid source branch from GitHub.`);
  }
}

function worktreeLocation(git, number) {
  // Always place new worktrees next to the original checkout, even from a linked worktree.
  const trees = git('worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map(record => {
    const [path, ...fields] = record.split('\0');
    const prefix = 'branch refs/heads/';
    return { path: path.slice('worktree '.length), branch: fields.find(f => f.startsWith(prefix))?.slice(prefix.length) };
  });
  const directory = `${trees[0].path}-pr-${number}`;
  const existing = trees.find(tree => tree.path === directory);
  if (!existing && existsSync(directory)) throw new Error(`Cannot reuse ${directory}. The path is already occupied.`);
  if (existing && !existsSync(directory)) throw new Error(`Missing worktree folder ${directory}. Check git worktree list.`);
  if (existing && !existing.branch) throw new Error(`Detached HEAD in ${directory}. Switch back to the PR branch first.`);
  const busy = trees.find(tree => tree.branch === 'pr-' + number && tree.path !== directory);
  if (!existing && busy) throw new Error(`Branch ${busy.branch} is already checked out in ${busy.path}.`);
  return { directory, existing };
}

function fetchHead(git, source, head, sha, label) {
  // Check the actual branch tip against the API response before changing any tracking ref.
  const temporary = 'refs/artemio/pr-fetch/' + randomUUID();
  try {
    git('fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', source, head + ':' + temporary);
  } catch (error) {
    const detail = error.stderr || '';
    if (/couldn't find remote ref/i.test(detail)) throw new Error(`${label}: The source branch was deleted or renamed.`);
    if (/authentication failed|permission denied|repository .*not found|could not read username/i.test(detail)) {
      throw new Error(`${label}: Cannot access the fork. Check your Git credentials and repository permissions.`);
    }
    throw new Error(`${label}: Git fetch failed. Check your network and access to the fork, then retry.`);
  }
  try {
    if (git('rev-parse', temporary) !== sha) throw new Error(`${label}: The PR branch changed during checkout. Please retry.`);
  } finally {
    git('update-ref', '-d', temporary);
  }
}

async function prepareWorktree(number, { cwd = process.cwd(), getPR = pullRequest, env = process.env } = {}) {
  if (!/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(Number(number))) throw new Error('Usage: make pr 123');
  const git = (...args) => execFileSync('git', args, {
    cwd, env: { ...env, LC_ALL: 'C' }, encoding: 'utf8', stdio: 'pipe',
    timeout: args[0] === 'fetch' ? 120000 : undefined,
  }).trimEnd();
  const origin = githubRemote(git('config', '--default', '', '--get', 'remote.origin.url'));
  const pr = await getPR(origin.name, number, env);
  checkPR(pr, number, git);
  const { directory, existing } = worktreeLocation(git, number);
  const { repo, ref: branch, sha } = pr.head;
  const fork = repo.full_name;
  const head = 'refs/heads/' + branch;

  const id = 'pr-' + number;
  const local = existing?.branch || id;
  const localRef = 'refs/heads/' + local;
  const known = git('branch', '--list', '--format=%(refname)', '--', local) === localRef;
  const url = origin.prefix + fork + '.git';
  let remote = id;
  if (known) {
    // Reuse manually created worktrees too, but never redirect a different branch.
    remote = git('for-each-ref', '--format=%(upstream:remotename)', localRef);
    const expected = `refs/remotes/${remote}/${branch}`;
    const matches = candidate => githubRemote(candidate).name.toLowerCase() === fork.toLowerCase();
    if (!remote || !matches(git('config', '--get-all', `remote.${remote}.url`)) ||
      git('remote', 'get-url', '--push', '--all', remote).includes('\n') ||
      !matches(git('config', '--default', url, '--get', `remote.${remote}.pushurl`)) ||
      git('rev-parse', '--symbolic-full-name', local + '@{upstream}') !== expected ||
      git('rev-parse', '--symbolic-full-name', local + '@{push}') !== expected) {
      throw new Error(`Branch ${local} already exists and does not track ${fork}:${branch} for pull and push.`);
    }
  } else if (existing || git('remote').split('\n').includes(remote) ||
      git('for-each-ref', '--format=%(refname)', 'refs/remotes/' + remote)) {
    throw new Error(`Cannot reuse ${id}. Check git branch -vv and git remote -v.`);
  }

  const tracking = `refs/remotes/${remote}/${branch}`;
  fetchHead(git, known ? remote : url, head, sha, `PR #${number} (${fork}:${branch})`);
  if (known) {
    // Never reset, merge or rebase an existing review branch.
    git('update-ref', tracking, sha);
    if (!existing) git('worktree', 'add', directory, local);
  } else {
    // Each PR gets its own push refspec, even when several forks call their branch main.
    git('remote', 'add', '--no-tags', '-t', branch, remote, url);
    let createdBranch = false;
    try {
      git('update-ref', tracking, sha);
      git('config', '--local', `remote.${remote}.push`, `${localRef}:${head}`);
      git('branch', '--track', local, tracking);
      createdBranch = true;
      git('config', '--local', `branch.${local}.pushRemote`, remote);
      git('config', '--local', `branch.${local}.rebase`, 'true');
      git('worktree', 'add', directory, local);
    } catch (error) {
      // Only undo our own setup. A checkout hook may have left a live worktree.
      if (createdBranch) {
        if (git('for-each-ref', '--format=%(worktreepath)', localRef) || git('rev-parse', localRef) !== sha) throw error;
        git('branch', '-d', local);
      }
      git('remote', 'remove', remote);
      throw error;
    }
  }
  const status = git('-C', directory, 'status', '--short', '--branch').split('\n')[0];
  const restricted = fork.toLowerCase() !== origin.name.toLowerCase() &&
    !pr.maintainer_can_modify && !pr.head.repo.permissions?.push;
  return { directory, local, fork, branch, status, restricted };
}

if (require.main === module) {
  prepareWorktree(process.env.PR).then(({ directory, fork, branch, status, restricted }) => {
    console.log(`PR #${process.env.PR} · ${fork}:${branch}\n${status}\ncd '${directory.replaceAll("'", "'\\''")}'`);
    if (restricted) console.warn('Maintainer edits are disabled. Pushing requires write access to the fork.');
  }).catch(error => {
    console.error(error.code === 'ENOENT' ? 'Git is not installed or missing from PATH.' : error.stderr?.trim() || error.message);
    process.exitCode = 1;
  });
}

module.exports = { prepareWorktree, pullRequest };
