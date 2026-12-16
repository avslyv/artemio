const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { MAX_FILE_BYTES, DOCUMENT_EXTENSIONS, extensionOf, ocrImage } = require('../knowledge/file-formats.cjs');

const runFile = promisify(execFile);
const LIMIT = 10;
const TEXT_EXTENSIONS = new Set((
  'txt md mdx rst adoc csv tsv json jsonl xml yaml yml toml ini log ' +
  'ipynb srt vtt ass diff patch tex bib properties conf cfg gradle graphql ' +
  'js jsx mjs cjs ts tsx vue svelte css scss less html htm sql ' +
  'py r rb php pl lua sh bash zsh fish ps1 bat cmd ' +
  'go rs java kt kts scala cs c h cpp cc cxx hpp swift m mm'
).split(' '));
const TEXT_NAMES = new Set(['readme', 'license', 'changelog', 'makefile', 'dockerfile', 'gemfile', 'rakefile']);
const IGNORED_DIRECTORIES = new Set(['node_modules', '__pycache__', '$recycle.bin', 'system volume information']);

const visibleName = name => !name.startsWith('.') && !/\p{Cc}/u.test(name);
const textFile = file => TEXT_EXTENSIONS.has(extensionOf(file)) || TEXT_NAMES.has(path.basename(file).toLowerCase());
function supported(file) {
  const extension = extensionOf(file);
  return extension === 'pdf' || DOCUMENT_EXTENSIONS.includes(extension) || ocrImage(extension, process.platform === 'darwin') || textFile(file);
}
const normalize = value => value.normalize('NFC').toLowerCase().replaceAll('\\', '/');
const within = (folder, file) => {
  const relative = path.relative(folder, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

function score(file, name, query, terms) {
  const basename = normalize(name);
  if (!query || basename === query || basename.slice(0, basename.length - path.extname(basename).length) === query) return 0;
  if (basename.startsWith(query)) return 1;
  if (terms.every(term => basename.includes(term))) return 2;
  const filename = normalize(file);
  return (query.includes('/') || terms.length > 1) && terms.every(term => filename.includes(term)) ? 3 : Infinity;
}

function compare(a, b) {
  return a.score - b.score || a.depth - b.depth || a.name.localeCompare(b.name) || a.file.localeCompare(b.file);
}

function searchableDirectory(name) {
  const lower = name.toLowerCase();
  return visibleName(name) && !IGNORED_DIRECTORIES.has(lower) && !lower.endsWith('.app');
}

async function* walk(roots, skip, signal) {
  const queued = new Set();
  let layer = [];
  function enqueue(directory, depth) {
    if (queued.has(directory) || skip(directory)) return;
    queued.add(directory);
    layer.push({ directory, depth });
  }
  for (const root of roots) enqueue(root, 0);
  while (layer.length && !signal.aborted) {
    const directories = layer;
    layer = [];
    for (let offset = 0; offset < directories.length && !signal.aborted; offset += 8) {
      const batch = await Promise.all(directories.slice(offset, offset + 8).map(async current => {
        const entries = await fs.readdir(current.directory, { withFileTypes: true }).catch(() => []);
        return { ...current, entries };
      }));
      if (signal.aborted) return;
      const files = [];
      for (const { directory, depth, entries } of batch) {
        for (const entry of entries) {
          if (entry.isDirectory() && searchableDirectory(entry.name)) enqueue(path.join(directory, entry.name), depth + 1);
          if (entry.isFile() && visibleName(entry.name) && supported(entry.name)) {
            files.push({ file: path.join(directory, entry.name), name: entry.name, depth });
          }
        }
      }
      yield files;
    }
  }
}

async function candidates(files, matches, query, terms, signal) {
  const ranked = files.filter(({file}) => !matches.has(file)).map(entry => ({
    ...entry,
    score: score(entry.file, entry.name, query, terms),
  })).filter(item => Number.isFinite(item.score)).sort(compare);
  for (let index = 0; index < ranked.length && !signal.aborted; index += 8) {
    if (matches.size === LIMIT && compare(ranked[index], [...matches.values()].at(-1)) >= 0) break;
    const batch = await Promise.all(ranked.slice(index, index + 8).map(async item => {
      const info = await fs.lstat(item.file).catch(() => null);
      return info?.isFile() && info.size <= MAX_FILE_BYTES ? item : null;
    }));
    for (const item of batch) if (item) matches.set(item.file, item);
    const best = [...matches.values()].sort(compare).slice(0, LIMIT);
    matches.clear();
    for (const item of best) matches.set(item.file, item);
  }
}

async function spotlight(term, signal) {
  try {
    const { stdout } = await runFile('/usr/bin/mdfind', ['-0', '-name', term], {
      signal, timeout: 2200, maxBuffer: 8 * 1024 * 1024,
    });
    return stdout.split('\0').filter(path.isAbsolute);
  } catch {
    return [];
  }
}

async function computerRoots(signal) {
  const home = os.homedir();
  if (process.platform !== 'win32') {
    return process.platform === 'darwin' ? [home, '/Volumes', '/'] : [home, '/run/media', '/'];
  }
  const script = "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -in 'Fixed','Removable' -and $_.IsReady } | ForEach-Object Name";
  const systemDrive = path.parse(os.homedir()).root;
  try {
    const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      signal, timeout: 3000, windowsHide: true,
    });
    return [home, ...stdout.split(/\r?\n/).map(line => line.trim()).filter(line => /^[a-z]:\\$/i.test(line)), systemDrive];
  } catch {
    return [home, systemDrive];
  }
}

async function searchFiles({ directory, query, excluded, signal, publish }) {
  const value = normalize(query.trim());
  const terms = value.split(/\s+/).filter(Boolean);
  const excludedPath = file => within(excluded, file);
  const nearby = new Map(), elsewhere = new Map();
  const nearbySignal = AbortSignal.any([signal, AbortSignal.timeout(450)]);
  const localSkip = file => excludedPath(file) && !within(excluded, directory);
  for await (const files of walk([directory], localSkip, nearbySignal)) {
    await candidates(files, nearby, value, terms, nearbySignal);
    if (!value && nearby.size === LIMIT) break;
  }
  if (signal.aborted) return;

  const global = value.length >= 2;
  publish({ nearby: [...nearby.values()], elsewhere: [], searching: global });
  if (!global) return;

  const localComplete = !nearbySignal.aborted;
  const skip = file => within(directory, file) ? localComplete || localSkip(file) : excludedPath(file) || (
    process.platform === 'linux' && ['/dev', '/proc', '/sys', '/run'].some(folder => within(folder, file)) && !within('/run/media', file)
  ) || (
    process.platform === 'darwin' && ['/System', '/private/var', '/dev'].some(folder => within(folder, file))
  ) || (
    process.platform === 'win32' && /^(?:windows|program files(?: \(x86\))?|programdata)$/i.test(file.slice(path.parse(file).root.length))
  );
  const emit = searching => {
    if (!signal.aborted) publish({ nearby: [...nearby.values()], elsewhere: [...elsewhere.values()], searching });
  };
  async function collect(files) {
    const local = [], global = [];
    for (const entry of files) {
      if (within(directory, entry.file)) local.push({ ...entry, depth: path.relative(directory, entry.file).split(path.sep).length - 1 });
      else global.push(entry);
    }
    await candidates(local, nearby, value, terms, signal);
    await candidates(global, elsewhere, value, terms, signal);
  }
  if (process.platform === 'darwin') {
    const term = terms.at(-1)?.split('/').filter(Boolean).at(-1);
    if (term && !term.startsWith('-')) {
      const indexed = await spotlight(term, signal);
      await collect(indexed.filter(file => {
        const name = path.basename(file);
        return !skip(file) && visibleName(name) && supported(name) && path.dirname(file).split(path.sep).filter(Boolean).every(searchableDirectory);
      }).map(file => ({ file, name: path.basename(file), depth: file.split(path.sep).length })));
    }
    if (elsewhere.size) emit(!localComplete || elsewhere.size < LIMIT);
  }
  if ((localComplete && elsewhere.size >= LIMIT) || signal.aborted) return;

  // Keep the search on demand. Walk volumes lazily and stop as soon as the query changes.
  const roots = [directory, ...await computerRoots(signal)];
  let lastUpdate = 0, lastFiles;
  for await (const files of walk(roots, skip, signal)) {
    await collect(files);
    if (localComplete && elsewhere.size >= LIMIT && [...elsewhere.values()].every(item => item.score <= 1)) break;
    if ((nearby.size || elsewhere.size) && Date.now() - lastUpdate >= 180) {
      const current = [...nearby.keys(), ...elsewhere.keys()].join('\0');
      if (current !== lastFiles) { emit(true); lastFiles = current; lastUpdate = Date.now(); }
    }
  }
  emit(false);
}

module.exports = { searchFiles };
