// The editor and providers work with flat strings. Keep the provenance of those
// fields on the main-process records only. On disk it is the set of keys in overrides.
const editedFields = new WeakMap();

function markEdit(record, key, edited = true) {
  if (!editedFields.has(record)) editedFields.set(record, new Set());
  if (edited) editedFields.get(record).add(key);
  else editedFields.get(record).delete(key);
}

function hasEdit(record, key) {
  return editedFields.get(record)?.has(key) ?? false;
}

function copyRecord(record, changes = {}) {
  const result = { ...record, ...changes };
  if (editedFields.has(record)) editedFields.set(result, new Set(editedFields.get(record)));
  return result;
}

function editedValues(record, defaults) {
  const values = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = record[key];
    if (typeof value === 'string' && (hasEdit(record, key) || value !== fallback)) values[key] = value;
  }
  return values;
}

function applyEdits(record, values, fields) {
  for (const key of fields) {
    if (typeof values?.[key] !== 'string') continue;
    record[key] = values[key];
    markEdit(record, key);
  }
  return record;
}

module.exports = { copyRecord, markEdit, hasEdit, editedValues, applyEdits };
