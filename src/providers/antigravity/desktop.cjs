const fs = require('node:fs/promises');
const path = require('node:path');
const { UiError } = require('../../shared/errors.cjs');

const DESKTOP_PREFIX = 'desktop:';
const CHAT_FILE = /^([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(db|pb)$/i;
const SUMMARY_LIMIT = 128 * 1024 * 1024;

const isDirectory = async file => (await fs.lstat(file).catch(ignoreMissing))?.isDirectory();
const isFile = async file => (await fs.lstat(file).catch(ignoreMissing))?.isFile();

function ignoreMissing(error) {
  if (error.code !== 'ENOENT') throw error;
}

function unavailable() {
  return new UiError('This conversation is unavailable in the selected Antigravity profile.');
}

function desktopChatId(value) {
  if (typeof value !== 'string' || !value.startsWith(DESKTOP_PREFIX)) return '';
  return CHAT_FILE.exec(`${value.slice(DESKTOP_PREFIX.length)}.pb`)?.[1] || '';
}

// The legacy index is a protobuf map of conversation IDs to summaries. Read only
// its length-delimited fields. The CLI itself reads the copied trajectory file.
function* messageFields(bytes, field) {
  let offset = 0;
  function varint() {
    let value = 0;
    for (let shift = 0; shift < 70 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error('Invalid Antigravity summary.');
  }
  while (offset < bytes.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) { varint(); continue; }
    const size = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    const end = offset + size;
    if (size < 0 || !Number.isSafeInteger(end) || end > bytes.length) throw new Error('Invalid Antigravity summary.');
    if (wire === 2 && Math.floor(tag / 8) === field) yield bytes.subarray(offset, end);
    offset = end;
  }
}

async function desktopTitles(root) {
  const titles = new Map();
  const legacyIndex = path.join(root, 'agyhub_summaries_proto.pb');
  const stat = await fs.lstat(legacyIndex).catch(ignoreMissing);
  if (stat?.isFile() && stat.size <= SUMMARY_LIMIT) {
    try {
      for (const entry of messageFields(await fs.readFile(legacyIndex), 1)) {
        const id = messageFields(entry, 1).next().value?.toString();
        const summary = messageFields(entry, 2).next().value;
        const title = summary && messageFields(summary, 1).next().value?.toString().trim();
        if (id && title) titles.set(id, title);
      }
    } catch { /* The individual conversation files can still be listed by ID. */ }
  }
  const sqliteIndex = path.join(root, 'conversation_summaries.db');
  if (await isFile(sqliteIndex)) {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(sqliteIndex, { readOnly: true });
      try {
        for (const row of db.prepare('SELECT conversation_id, title FROM conversation_summaries').iterate()) {
          if (typeof row.title === 'string' && row.title.trim()) titles.set(row.conversation_id, row.title.trim());
        }
      } finally { db.close(); }
    } catch { /* A missing or unreadable index does not prevent opening a saved chat. */ }
  }
  return titles;
}

async function desktopDirectory(home) {
  const root = path.join(home, 'antigravity');
  if (await isDirectory(root) && await isDirectory(path.join(root, 'conversations'))) return root;
}

async function listDesktopChats(home, limit) {
  const root = await desktopDirectory(home);
  if (!root) return [];
  const directory = path.join(root, 'conversations');
  const [titles, files] = await Promise.all([desktopTitles(root), fs.readdir(directory, { withFileTypes: true })]);
  const chats = new Map();
  for (const file of files) {
    const match = file.isFile() && CHAT_FILE.exec(file.name);
    if (!match) continue;
    const [, id, extension] = match;
    if (chats.has(id) && extension === 'pb') continue;
    const stat = await fs.lstat(path.join(directory, file.name)).catch(ignoreMissing);
    if (stat?.isFile() && stat.size) chats.set(id, { id, updated: stat.mtimeMs });
  }
  return [...chats.values()].sort((a, b) => b.updated - a.updated).slice(0, limit)
    .map(({ id }) => ({ id: `${DESKTOP_PREFIX}${id}`, title: titles.get(id) || id, source: 'desktop' }));
}

async function copyTrajectory(source, destination, extension) {
  if (extension === 'pb') {
    await fs.copyFile(source, destination);
    return;
  }
  const { DatabaseSync, backup } = require('node:sqlite');
  const db = new DatabaseSync(source, { readOnly: true });
  try { await backup(db, destination); }
  finally { db.close(); }
}

async function prepareDesktopChat(home, id) {
  if (!desktopChatId(`${DESKTOP_PREFIX}${id}`)) throw unavailable();
  const store = path.join('artemio-imports', id);
  const destination = path.join(home, store);
  const parent = path.dirname(destination);
  const useCopy = async () => await isDirectory(destination) && await isDirectory(path.join(destination, 'conversations'));
  if (await isDirectory(parent) && await useCopy()) return store;

  const root = await desktopDirectory(home);
  if (!root) throw unavailable();
  const source = path.join(root, 'conversations', id);
  const extension = await isFile(`${source}.db`) ? 'db' : await isFile(`${source}.pb`) ? 'pb' : '';
  if (!extension) throw unavailable();
  await fs.mkdir(parent, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  if (!await isDirectory(parent)) throw unavailable();
  const staging = await fs.mkdtemp(path.join(parent, '.import-'));
  try {
    await fs.mkdir(path.join(staging, 'conversations'));
    await copyTrajectory(`${source}.${extension}`, path.join(staging, 'conversations', `${id}.${extension}`), extension);
    try { await fs.rename(staging, destination); }
    catch (error) { if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || !await useCopy()) throw error; }
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
  return store;
}

module.exports = { desktopChatId, listDesktopChats, prepareDesktopChat };
