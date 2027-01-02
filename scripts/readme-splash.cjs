const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const { repository } = require('../package.json');

const repo = repository.replace(/^github:/, '');
const releases = `https://github.com/${repo}/releases`;
const readmes = { en: 'README.md', ru: 'README.ru.md' };

async function latestRelease(request = fetch) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const api = `https://api.github.com/repos/${repo}/releases`;
  const get = suffix => request(api + suffix, {
    headers, redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  const response = await get('/latest');
  if (response.status === 404) {
    // A missing repository or a temporary API error must not erase valid downloads.
    const list = await get('?per_page=100');
    if (list.ok && !list.headers.get('link')?.includes('rel="next"') &&
        (await list.json()).every(item => item.draft || item.prerelease)) return null;
  }
  if (!response.ok) throw new Error(`GitHub Releases returned HTTP ${response.status}`);
  return response.json();
}

function downloads(release) {
  if (release === null) return { buttons: {} };
  const { tag_name: tag, assets } = release;
  const version = /^v?((?:(?:0|[1-9]\d*)\.){2}(?:0|[1-9]\d*))$/.exec(tag)?.[1];
  if (!version || release.draft !== false || release.prerelease !== false || !Date.parse(release.published_at)) {
    throw new Error('Expected a published stable release.');
  }
  const files = new Map(assets.filter(asset => asset.state === 'uploaded' && asset.size > 0)
    .map(asset => [asset.name, asset.browser_download_url]));
  const packages = {
    macos: `artemio-${version}-darwin-arm64.dmg`,
    windows: `artemio-${version}-windows-x64-setup.exe`,
    linux: `artemio_${version}_amd64.deb`,
  };
  const buttons = {};
  for (const [platform, name] of Object.entries(packages)) {
    if (!files.has(name)) continue;
    const url = files.get(name);
    if (url !== `${releases}/download/${tag}/${name}`) throw new Error(`Unexpected download URL for ${name}`);
    buttons[platform] = { name, url };
  }
  const extras = files.has(`artemio-${version}-darwin-arm64.zip`) && files.has(`artemio-${version}-linux-arm64.tar.gz`);
  return { tag, version, buttons, extras };
}

function replaceBlock(text, name, content) {
  const start = `<!-- artemio:${name} -->`;
  const end = `<!-- /artemio:${name} -->`;
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 || j < i || i !== text.lastIndexOf(start) || j !== text.lastIndexOf(end)) {
    throw new Error(`Expected exactly one artemio:${name} block.`);
  }
  return text.slice(0, i + start.length) + content + text.slice(j);
}

function renderGarland(sources, enabled) {
  if (enabled !== 'true' && enabled !== 'false') throw new Error('Expected --garland true or false.');
  const content = enabled === 'true' ? [
    '',
    '  <br><picture>',
    '    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/garland.svg#still">',
    '    <img src="docs/media/garland.svg" width="100%" alt="">',
    '  </picture>',
    '  ',
  ].join('\n') : '';
  return Object.fromEntries(Object.values(readmes).map(file =>
    [file, replaceBlock(sources[file], 'garland', content)]));
}

function updateReadme(text, language, { tag, buttons, extras }) {
  const ru = language === 'ru';
  const alt = ru ? {
    macos: 'Скачать Artёmio для macOS, DMG для Apple Silicon',
    windows: 'Скачать Artёmio для Windows, установщик EXE для x64',
    linux: 'Скачать Artёmio для Linux, пакет DEB для x64',
  } : {
    macos: 'Download Artёmio for macOS, Apple Silicon DMG',
    windows: 'Download Artёmio for Windows, x64 EXE installer',
    linux: 'Download Artёmio for Linux, x64 DEB package',
  };
  const links = Object.entries(buttons).map(([platform, { url }]) =>
    `  <a href="${url}"><img src="docs/media/download-${platform}.svg" width="224" alt="${alt[platform]}"></a>`);
  const block = [];
  const releaseURL = tag ? `${releases}/tag/${tag}` : releases;
  if (tag) {
    const title = ru ? `Версия Artёmio ${tag}` : `Artёmio version ${tag}`;
    block.push('<p align="center">',
      `  <a href="${releaseURL}"><img src="docs/media/version-${language}.svg" alt="${title}"></a>`, '</p>');
  }
  let all = ru ? 'Все релизы' : 'All releases';
  if (tag) all = ru ? `Все сборки ${tag}` : `All ${tag} downloads`;
  if (extras) all += ru ? ', включая ZIP, tar.gz и ARM64' : ', including ZIP, tar.gz and ARM64';
  if (links.length) links[links.length - 1] += '<br>';
  block.push('<p align="center">', ...links, `  <a href="${releaseURL}">${all}</a>`, '</p>');
  text = replaceBlock(text, 'downloads', '\n' + block.join('\n') + '\n');
  text = replaceBlock(text, 'exe', buttons.windows ? ' `' + buttons.windows.name + '`' : '');
  const install = ru ? ' командой ' : ' with ';
  return replaceBlock(text, 'deb', buttons.linux ? install + '`sudo apt install ./' + buttons.linux.name + '`' : '');
}

// Draw the small alphabet as pixels so the lettering needs no external fonts.
const pixels = {
  '0': '.###. #...# #...# #...# #...# #...# .###.',
  '1': '..#.. .##.. ..#.. ..#.. ..#.. ..#.. #####',
  '2': '.###. #...# ....# ...#. ..#.. .#... #####',
  '3': '####. ....# ....# .###. ....# ....# ####.',
  '4': '...#. ..##. .#.#. #..#. ##### ...#. ...#.',
  '5': '##### #.... #.... ####. ....# ....# ####.',
  '6': '.###. #.... #.... ####. #...# #...# .###.',
  '7': '##### ....# ...#. ..#.. .#... .#... .#...',
  '8': '.###. #...# #...# .###. #...# #...# .###.',
  '9': '.###. #...# #...# .#### ....# ....# .###.',
  '.': '. . . . . . #',
  '!': '# # # # # . #',
  V: '#...# #...# #...# #...# #...# .#.#. ..#..',
  e: '..... ..... .###. #...# ##### #.... .####',
  h: '#.... #.... ####. #...# #...# #...# #...#',
  i: '# . # # # # #',
  n: '..... ..... ####. #...# #...# #...# #...#',
  o: '..... ..... .###. #...# #...# #...# .###.',
  r: '.... .... #.## ##.. #... #... #...',
  s: '..... ..... .#### #.... .###. ....# ####.',
  В: '####. #...# #...# ####. #...# #...# ####.',
  а: '..... ..... .###. ....# .#### #...# .####',
  д: '....... ....... ..####. ..#..#. ..#..#. .#...#. ####### #.....#',
  ж: '....... ....... #..#..# .#.#.#. ..###.. .#.#.#. #..#..#',
  и: '..... ..... #...# #..## #.#.# ##..# #...#',
  н: '..... ..... #...# #...# ##### #...# #...#',
  п: '..... ..... ##### #...# #...# #...# #...#',
  р: '..... ..... ####. #...# #...# #...# ####. #.... #....',
  с: '..... ..... .#### #.... #.... #.... .####',
  т: '..... ..... ##### ..#.. ..#.. ..#.. ..#..',
  у: '..... ..... #...# #...# #...# #...# .#### ....# .###.',
  я: '..... ..... .#### #...# .#### .#..# #...#',
};
pixels.е = pixels.e;
pixels.о = pixels.o;

function splash(message) {
  if (!message) return '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n';

  let x = 0;
  let path = '';
  for (const letter of message) {
    if (letter === ' ') {
      x += 4;
      continue;
    }
    const rows = pixels[letter].split(' ');
    for (const [y, row] of rows.entries()) {
      for (const run of row.matchAll(/#+/g)) {
        path += `M${x + run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
      }
    }
    x += rows[0].length + 1;
  }
  // Leave room for the full pulse and the vertical rise at 8 degrees.
  const width = Math.ceil(x * 1.05) + 5;
  const height = Math.ceil(width * 0.14) + 13;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 3}" height="${height * 3}" viewBox="0 0 ${width} ${height}" role="img">
  <title>${message}</title>
  <style>
    @media (prefers-reduced-motion: no-preference) {
      .pulse { animation: pulse 0.6s ease-in-out infinite alternate }
      @keyframes pulse { to { transform: scale(1.05) } }
    }
  </style>
  <defs><path id="letters" d="${path}"/></defs>
  <g transform="translate(${width / 2} ${height / 2}) rotate(-8)">
    <g class="pulse">
      <g transform="translate(${-x / 2} -4)">
        <use href="#letters" x="0.8" y="1" fill="#573300" stroke="#382200" stroke-width="0.8"/>
        <use href="#letters" fill="#ffff55" stroke="#382200" stroke-width="0.8" paint-order="stroke"/>
      </g>
    </g>
  </g>
</svg>\n`;
}

function render(release, sources) {
  const data = downloads(release);
  const output = {};
  for (const [language, file] of Object.entries(readmes)) {
    output[file] = updateReadme(sources[file], language, data);
    const title = language === 'ru' ? `Версия ${data.version} уже доступна!` : `Version ${data.version} is here!`;
    output[`docs/media/version-${language}.svg`] = splash(data.version && title);
  }
  return output;
}

async function main() {
  const { values: { write, garland } } = parseArgs({
    options: { write: { type: 'boolean' }, garland: { type: 'string' } },
  });
  const directory = write ? '.' : '.build/readme-splash';
  const sources = Object.fromEntries(Object.values(readmes).map(file => [file, readFileSync(file, 'utf8')]));
  const output = garland === undefined
    ? render(await latestRelease(), sources)
    : renderGarland(sources, garland);
  mkdirSync(join(directory, 'docs/media'), { recursive: true });
  for (const [file, contents] of Object.entries(output)) writeFileSync(join(directory, file), contents);
  console.log(`Updated ${Object.keys(output).join(', ')} in ${directory}`);
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { latestRelease, render, renderGarland };
