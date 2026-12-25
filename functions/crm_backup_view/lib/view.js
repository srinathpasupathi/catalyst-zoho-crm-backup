'use strict';

const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { AppError } = require('./errors');

const notFound = (code, message) => new AppError(404, code, message);

// How was this record in the newest backup that is not newer than `date`? Goes back
// from there, one backup after the other, until one of them says something about the
// record. A full backup always does: if the record is not in it, it did not exist.
async function recordOn({ store, module, id, date }) {
  const day = (await store.days()).filter((other) => other <= date).at(-1);
  if (!day) throw notFound('no_backup', `There is no finished backup from ${date} or before`);
  const newest = await store.manifest(day);
  if (!newest.modules[module]) throw notFound('no_module', `${module} is not in the backup of ${day}`);
  const answer = { module, id, asked_for: date, backup: day, backup_started_at: newest.started_at };

  for (let manifest = newest; ;) {
    const part = manifest.modules[module];
    // Records first: one that was deleted and then restored is in both lists.
    const record = await findRecord(store, part, id);
    if (record) return { ...answer, status: 'found', saved_in: manifest.day, record };
    const deleted = await findDeleted(store, part, id);
    if (deleted) return { ...answer, status: 'deleted', saved_in: manifest.day, deleted_time: deleted.deleted_time };
    if (part.kind === 'full') return { ...answer, status: 'not_there', saved_in: manifest.day };
    manifest = await store.manifest(manifest.follows);
  }
}

// The files are sorted by ID, so at most one of them can have the record.
async function findRecord(store, part, id) {
  const wanted = BigInt(id);
  const file = part.files.find((f) => f.type === 'records' && BigInt(f.first_id) <= wanted && wanted <= BigInt(f.last_id));
  return file && (await rowsOf(store, file)).find((row) => String(row.id) === id);
}
async function findDeleted(store, part, id) {
  for (const file of part.files.filter((f) => f.type === 'deleted')) {
    const row = (await rowsOf(store, file)).find((r) => r.id === id);
    if (row) return row;
  }
  return undefined;
}

async function rowsOf(store, file) {
  const body = await store.read(file.key);
  const isZipped = body[0] === 0x1f && body[1] === 0x8b; // something on the way may have unpacked it
  const text = (isZipped ? gunzipSync(body) : body).toString('utf8');
  // Better no answer than a wrong one.
  if (createHash('sha256').update(text).digest('hex') !== file.sha256) throw new AppError(500, 'damaged_file', `A file of this backup is damaged: ${file.key}`);
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function listBackups(store, count = 60) {
  const days = (await store.days()).slice(-count).reverse();
  return { days };
}

module.exports = { recordOn, listBackups };
