const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { latestRelease, render, renderGarland } = require('../scripts/readme-splash.cjs');

const readmes = ['README.md', 'README.ru.md'];
const sources = Object.fromEntries(readmes.map(file => [file, readFileSync(join(__dirname, '..', file), 'utf8')]));

function release(tag) {
  const v = tag.replace(/^v/, '');
  const files = [
    `artemio_${v}_arm64.deb`, `artemio-${v}-darwin-arm64.zip`, `artemio-${v}-linux-arm64.tar.gz`,
    `artemio-${v}-windows-x64-setup.exe`, `artemio_${v}_amd64.deb`, `artemio-${v}-darwin-arm64.dmg`,
  ];
  return {
    tag_name: tag, draft: false, prerelease: false, published_at: '2026-01-01T00:00:00Z',
    assets: files.map(name => ({
      name, state: 'uploaded', size: 1024,
      browser_download_url: `https://github.com/avslyv/artemio/releases/download/${tag}/${name}`,
    })),
  };
}

test('the garland toggles below both banners and survives release updates in either state', () => {
  const hidden = renderGarland(sources, 'false');
  const shown = renderGarland(hidden, 'true');
  assert.deepEqual(Object.keys(shown), readmes);
  for (const file of readmes) {
    const image = '<img src="docs/media/garland.svg"';
    assert.equal(shown[file].split(image).length, 2);
    assert.ok(shown[file].includes('srcset="docs/media/garland.svg#still"'));
    const banner = shown[file].indexOf('docs/media/banner-');
    assert.ok(banner >= 0 && banner < shown[file].indexOf(image));
    assert.ok(shown[file].indexOf(image) < shown[file].indexOf('assets/artemio.png'));
    assert.ok(!hidden[file].includes('docs/media/garland.svg'));
    assert.equal(shown[file].replace(/<!-- artemio:garland -->[\s\S]*?<!-- \/artemio:garland -->/,
      '<!-- artemio:garland --><!-- /artemio:garland -->'), hidden[file]);
  }
  assert.deepEqual(renderGarland(shown, 'true'), shown);
  assert.deepEqual(renderGarland(shown, 'false'), hidden);
  assert.deepEqual(renderGarland(hidden, 'false'), hidden);
  for (const state of [hidden, shown]) {
    const next = render(release('v1.2.3'), state);
    for (const file of readmes) {
      assert.equal(next[file].split('<!-- artemio:downloads -->')[0], state[file].split('<!-- artemio:downloads -->')[0]);
    }
  }
});

test('garland updates reject invalid choices or damaged markers', () => {
  for (const value of ['', undefined, 'on', '0']) {
    assert.throws(() => renderGarland(sources, value), /true or false/);
  }
  for (const text of ['', sources['README.ru.md'] + '<!-- artemio:garland -->']) {
    assert.throws(() => renderGarland({ ...sources, 'README.ru.md': text }, 'true'), /exactly one/);
  }
});

test('the published release drives both localized banners, all three buttons and install examples', () => {
  const next = release('v1.10.2');
  const output = render(next, sources);
  assert.match(output['docs/media/version-en.svg'], /<title>Version 1\.10\.2 is here!<\/title>/);
  assert.match(output['docs/media/version-ru.svg'], /<title>Версия 1\.10\.2 уже доступна!<\/title>/);
  assert.match(output['README.md'], /All v1\.10\.2 downloads, including ZIP, tar\.gz and ARM64/);
  assert.match(output['README.ru.md'], /Все сборки v1\.10\.2, включая ZIP, tar\.gz и ARM64/);
  for (const file of readmes) {
    const links = Array.from(output[file].matchAll(/href="([^"]+)"><img src="docs\/media\/download-(\w+)\.svg"/g),
      ([, url, platform]) => [platform, url]);
    assert.deepEqual(links, [
      ['macos', next.assets[5].browser_download_url],
      ['windows', next.assets[3].browser_download_url],
      ['linux', next.assets[4].browser_download_url],
    ]);
    assert.ok(output[file].includes('/releases/tag/v1.10.2"'));
    assert.ok(output[file].includes('`artemio-1.10.2-windows-x64-setup.exe`'));
    assert.ok(output[file].includes('`sudo apt install ./artemio_1.10.2_amd64.deb`'));
  }
  assert.deepEqual(render(next, output), output);
});

test('moving Latest back to an older release restores all four files and preserves unrelated text', () => {
  const input = { ...sources, 'README.md': sources['README.md'] + '\nExample v9.9.9\n' };
  const old = render(release('1.9.9'), input);
  assert.ok(old['README.md'].includes('/releases/download/1.9.9/artemio-1.9.9-darwin-arm64.dmg'));
  assert.ok(old['README.md'].endsWith('Example v9.9.9\n'));
  assert.deepEqual(render(release('1.9.9'), render(release('v2.0.0'), old)), old);
});

test('unavailable packages never produce stale buttons, the wrong architecture or install commands', () => {
  const partial = release('v2.3.4');
  partial.assets.find(a => a.name.endsWith('.exe')).state = 'starter';
  partial.assets.find(a => a.name.endsWith('_amd64.deb')).size = 0;
  partial.assets = partial.assets.filter(a => !a.name.endsWith('.dmg'));
  const output = render(partial, sources);
  for (const file of readmes) {
    assert.doesNotMatch(output[file], /docs\/media\/download-|sudo apt install .\/artemio_|-windows-x64-setup\.exe/);
    assert.ok(output[file].includes('/releases/tag/v2.3.4"'));
  }
  assert.deepEqual(render(release('v2.3.4'), output), render(release('v2.3.4'), sources));
});

test('drafts, prereleases, invalid tags and unexpected asset URLs cannot change the README', () => {
  const next = release('v1.2.3');
  for (const patch of [{ draft: true }, { prerelease: true }, { published_at: null },
    { tag_name: 'latest' }, { tag_name: 'v02.0.0' }, { tag_name: 'v1.2.3-rc.1' }]) {
    assert.throws(() => render({ ...next, ...patch }, sources), /published stable release/);
  }
  next.assets.find(a => a.name.endsWith('.dmg')).browser_download_url = 'https://example.com/other.dmg';
  assert.throws(() => render(next, sources), /Unexpected download URL/);
});

test('missing or duplicate markers stop generation before writing either language', () => {
  for (const text of ['', sources['README.ru.md'] + '<!-- artemio:deb -->']) {
    assert.throws(() => render(release('v1.2.3'), { ...sources, 'README.ru.md': text }), /exactly one/);
  }
});

test('only a confirmed absence of published releases clears the banners and buttons', async () => {
  const missing = () => new Response(null, { status: 404 });
  const latest = await latestRelease(async url => url.endsWith('/latest')
    ? missing() : Response.json([{ draft: true }, { prerelease: true }]));
  assert.equal(latest, null);
  const output = render(latest, sources);
  for (const file of readmes) {
    assert.doesNotMatch(output[file], /docs\/media\/(?:download-|version-)|\/releases\/(?:download|tag)\//);
    assert.ok(output[file].includes('href="https://github.com/avslyv/artemio/releases"'));
  }
  for (const language of ['en', 'ru']) {
    assert.doesNotMatch(output[`docs/media/version-${language}.svg`], /<title>|<path/);
  }
  await assert.rejects(latestRelease(missing), /HTTP 404/);
  await assert.rejects(latestRelease(async url => url.endsWith('/latest')
    ? missing() : Response.json([release('v1.2.3')])), /HTTP 404/);
  await assert.rejects(latestRelease(async () => new Response(null, { status: 503 })), /HTTP 503/);
});
