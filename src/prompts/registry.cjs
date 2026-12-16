const { createHash } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { APP_NAME } = require('../shared/branding.cjs');
const { resolveLocale } = require('../shared/i18n.js');

const digest = text => createHash('sha256').update(text).digest('hex');
const slots = text => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort();
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').replace(/\n$/, '');

function validTranslation(source, translated) {
  return typeof translated === 'string' && translated.trim().length > 0 &&
    !translated.includes('\0') && JSON.stringify(slots(source)) === JSON.stringify(slots(translated));
}

// Only application resources are read here. IDs from history never become file paths.
function loadCatalog(directory = __dirname) {
  const manifest = JSON.parse(read(join(directory, 'catalog.json')));
  const sources = new Map();
  for (const section of ['system', 'actions', 'modes']) {
    for (const name of readdirSync(join(directory, section)).sort()) {
      if (!name.endsWith('.md')) continue;
      const key = section + '/' + name.slice(0, -3);
      const text = read(join(directory, section, name));
      if (!text.trim()) throw new Error('Empty prompt: ' + key);
      sources.set(key, { text, sourceHash: digest(text) });
    }
  }

  const localized = new Set([...manifest.localizedSystem, ...manifest.quickReplies]);
  const ids = new Set();
  for (const { id } of manifest.modes) {
    if (ids.has(id)) throw new Error('Duplicate mode: ' + id);
    ids.add(id);
    if (id !== 'plain') localized.add('modes/' + id);
  }
  for (const key of [...localized, ...Object.values(manifest.actions).map(row => row.prompt).filter(Boolean)]) {
    if (!sources.has(key)) throw new Error('Unknown catalog reference: ' + key);
  }
  const translations = new Map();
  for (const name of readdirSync(join(directory, 'locales')).sort()) {
    if (name.endsWith('.json')) translations.set(name.slice(0, -5), JSON.parse(read(join(directory, 'locales', name))));
  }
  const version = digest(JSON.stringify([manifest, [...sources], [...translations]]));
  return { manifest, sources, localized, translations, version };
}

function isCurrent(source, entry) {
  return source.sourceHash === entry?.sourceHash && validTranslation(source.text, entry.text);
}

function createRegistry(catalog) {
  const { sources, translations, localized } = catalog;
  const usable = new Map();
  for (const [locale, rows] of translations) {
    const current = new Map();
    for (const key of localized) {
      if (isCurrent(sources.get(key), rows[key])) current.set(key, rows[key].text);
    }
    usable.set(locale, current);
  }
  function prompt(id, locale, args = {}) {
    const source = sources.get(id);
    if (!source) throw new Error('Unknown prompt: ' + id);
    const language = usable.get(locale) || usable.get(resolveLocale(locale));
    const text = language?.get(id) ?? source.text;
    return text.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      if (key === 'appName') return APP_NAME;
      if (!Object.hasOwn(args, key)) throw new Error('Missing prompt parameter: ' + key);
      return String(args[key]);
    });
  }
  return { prompt, manifest: catalog.manifest, version: catalog.version };
}

module.exports = {
  ...createRegistry(loadCatalog()),
  loadCatalog, createRegistry, isCurrent, validTranslation, digest,
};
