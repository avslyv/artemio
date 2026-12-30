const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const workflow = readFileSync(join(__dirname, '../.github/workflows/release.yml'), 'utf8');
const step = workflow.split('      - name: Ensure the tag points to the built commit')[1]
  .split('        run: |\n')[1].split('\n      - ')[0].replace(/^          /gm, '');
const linux = 'artemio-0.2.1-linux-arm64.tar.gz';
const skip = ['bash', 'jq'].some(tool => spawnSync(tool, ['--version']).status !== 0) && 'requires Bash and jq';

// Exercise the write job in an isolated dist directory with a stateful, offline GitHub API.
const mock = `
cd "$RUNNER_TEMP/dist"
db="$RUNNER_TEMP/draft.json"
sleep() { :; }
if [[ "$OSTYPE" == darwin* ]]; then sha256sum() { shasum -a 256 "$@"; }; fi
gh() {
  case "$*" in
    "api --paginate "*)
      if [[ "$FAIL" == stale ]]; then echo '[]'
      elif [[ "$FAIL" == duplicate ]]; then jq -s '. + [ (.[0] | .id = 43) ]' "$db"
      else jq -s '.' "$db"; fi ;;
    *"/git/matching-refs/"*) echo '[{"ref":"refs/tags/v0.2.1"}]' ;;
    *"/commits/tags/"*) echo "$TAG_SHA" ;;
    *"/releases/generate-notes"*) echo '{"body":"Changes"}' ;;
    "api --method POST repos/test/app/releases "*)
      [[ ! -s "$db" && "$*" == *" -F draft=true "* && "$*" == *" -f tag_name=$TAG "* &&
         "$*" == *" -f target_commitish=$COMMIT "* && "$*" == *" -F body=@$RUNNER_TEMP/release-notes.md"* ]] || return 1
      jq -n --rawfile body "$RUNNER_TEMP/release-notes.md" '{
        id: 42, html_url: "https://github.com/test/app/releases/tag/untagged-abc", tag_name: "v0.2.1",
        draft: true, author: {login: "github-actions[bot]"}, body: $body, assets: []
      }' > "$db"
      if [[ "$FAIL" == wrong_tag ]]; then jq '.tag_name = "v0.2.0"' "$db"
      else cat "$db"; fi ;;
    "api repos/test/app/releases/42") cat "$db" ;;
    "api --method DELETE repos/test/app/releases/assets/123"*)
      jq 'del(.assets[] | select(.id == 123 and .state == "starter"))' "$db" > "$db.tmp" && mv "$db.tmp" "$db" ;;
    *) echo "Unexpected gh command: $*" >&2; return 1 ;;
  esac
}
curl() {
  local url="\${!#}" file digest
  [[ "$url" == "https://uploads.github.com/repos/test/app/releases/42/assets?name="* ]] || return 1
  file=\${url##*=}
  [[ "$*" == *" --upload-file $file "* && -f "$file" ]] || return 1
  echo "$file" >> "$RUNNER_TEMP/uploads"
  if [[ "$FAIL" == forbidden ]]; then echo 403; return 0; fi
  if [[ "$file" == "${linux}" && "$FAIL" == always ]]; then echo 408; return 0; fi
  if [[ "$file" == "${linux}" && "$FAIL" == lost && $(grep -cF "$file" "$RUNNER_TEMP/uploads") -lt 4 ]]; then
    echo 503; return 0
  fi
  if [[ "$file" == "${linux}" && "$FAIL" == once && ! -f "$db.failed" ]]; then
    touch "$db.failed"
    jq --arg file "$file" '.assets += [{id:123,name:$file,state:"starter",size:0}]' "$db" > "$db.tmp" && mv "$db.tmp" "$db"
    echo 408; return 0
  fi
  digest=$(sha256sum "$file" | cut -d' ' -f1)
  jq -e --arg file "$file" --arg digest "sha256:$digest" '
    if any(.assets[]; .name == $file) then error("duplicate")
    else .assets += [{name:$file,state:"uploaded",digest:$digest}] end' "$db" > "$db.tmp" && mv "$db.tmp" "$db"
  if [[ "$file" == "${linux}" && "$FAIL" == lost ]]; then return 28; fi
  echo 201
}
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'release-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'dist'));
  const files = ['darwin-arm64.dmg', 'darwin-arm64.zip', 'linux-arm64.tar.gz', 'linux-x64.tar.gz',
    'source.zip', 'windows-x64-setup.exe', 'windows-arm64.zip', 'windows-x64.zip'].map(name => 'artemio-0.2.1-' + name);
  files.push('artemio_0.2.1_amd64.deb', 'artemio_0.2.1_arm64.deb');
  for (const file of files) writeFileSync(join(dir, 'dist', file), file);
  writeFileSync(join(dir, 'dist/SHA256SUMS'), files.map(file =>
    createHash('sha256').update(file).digest('hex') + '  ' + file + '\n').join(''));
  writeFileSync(join(dir, 'release-template.md'), 'Intro\n{{changelog}}\nBanner\n');
  const db = join(dir, 'draft.json');
  writeFileSync(db, '');
  return {
    run: env => spawnSync('bash', ['-c', mock + step], {
      encoding: 'utf8', timeout: 10000,
      env: { PATH: process.env.PATH, GH_TOKEN: 'offline', GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REPOSITORY: 'test/app', GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '99',
        RUNNER_TEMP: dir, TAG: 'v0.2.1', COMMIT: 'a'.repeat(40), TAG_SHA: 'a'.repeat(40), FAIL: '', ...env },
    }),
    draft: () => JSON.parse(readFileSync(db, 'utf8')),
    save: draft => writeFileSync(db, JSON.stringify(draft)),
    uploads: () => readFileSync(join(dir, 'uploads'), 'utf8').trim().split('\n'),
  };
}

test('a newly created draft can receive all files before it appears in the releases list', { skip }, t => {
  const api = fixture(t);
  const result = api.run({ FAIL: 'stale' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /releases\/tag\/untagged-abc/);
  assert.match(api.draft().body, /Intro\nChanges[\s\S]*Banner\n+<!-- artemio:upload 99 /);
  assert.equal(api.draft().assets.length, 11);
  assert.equal(api.uploads().length, 11);
});

test('a creation response for another tag is rejected before upload', { skip }, t => {
  const api = fixture(t);
  const result = api.run({ FAIL: 'wrong_tag' });
  assert.match(result.stderr, /Expected a GitHub Actions draft for v0\.2\.1/);
  assert.notEqual(result.status, 0);
  assert.deepEqual(api.draft().assets, []);
});

test('a 408 retries only the interrupted file and clears its empty starter', { skip }, t => {
  const api = fixture(t);
  const result = api.run({ FAIL: 'once' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(api.draft().assets.length, 11);
  assert.equal(api.uploads().length, 12);
  assert.equal(api.uploads().filter(name => name === linux).length, 2);
});

test('a lost final response is accepted only when GitHub has the matching file', { skip }, t => {
  const api = fixture(t);
  const result = api.run({ FAIL: 'lost', GITHUB_EVENT_NAME: 'push' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(api.uploads().filter(name => name === linux).length, 4);
  assert.equal(api.draft().assets.length, 11);
});

test('a permission error stops without retrying', { skip }, t => {
  const api = fixture(t);
  const result = api.run({ FAIL: 'forbidden' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /HTTP 403/);
  assert.equal(api.uploads().length, 1);
});

test('exhausted retries leave a resumable draft and protect existing uploads', { skip }, t => {
  const api = fixture(t);
  assert.equal(api.run({ FAIL: 'always' }).status, 1);
  const partial = api.draft();
  assert.ok(partial.assets.length > 0);
  assert.equal(api.uploads().filter(name => name === linux).length, 4);
  const attempts = api.uploads().length;
  for (const env of [{ GITHUB_RUN_ID: '100' }, { TAG_SHA: 'b'.repeat(40) }, { FAIL: 'duplicate' }]) {
    assert.ok(api.run(env).status > 0);
  }
  for (const change of [{ draft: false }, { body: 'Manual draft' }, { author: { login: 'someone' } },
    { assets: [{ id: 123, name: linux, state: 'starter', size: 15 }] },
    { assets: [{ ...partial.assets[0], digest: 'sha256:wrong' }] }]) {
    api.save({ ...partial, ...change });
    assert.ok(api.run().status > 0);
  }
  assert.equal(api.uploads().length, attempts);
  api.save({ ...partial, body: partial.body + '\nEdited notes' });
  const result = api.run();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(api.draft().assets.length, 11);
  assert.match(api.draft().body, /Edited notes/);
  assert.equal(api.uploads().length - attempts, 11 - partial.assets.length);
});
