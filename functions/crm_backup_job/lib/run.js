'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { AppError } = require('./errors');
const { dayOf, crmTime, planStart, nextWork, manifestOf, daysToDelete } = require('./plan');

const MIN_LEFT_MS = 150000; // do not begin a page with less time than this
const REQUEST_MS = 90000; // for all CRM calls of one page
const manifestKey = (day) => `crm/manifests/${day}.json`;
const partsPath = (day) => `crm/parts/${day}/`;

/**
 * Does as much of today's backup as fits into this job, and returns a line for the log.
 *
 * Every page that was read becomes a file first and then a row with the next step number.
 * The number is in a unique column. So if two jobs work on the same day, one of them
 * cannot add its row, and stops. Its file is then not in any row, so not in the manifest.
 */
async function runBackup({ settings, store, crm, remainingMs, now = Date.now, log = () => {} }) {
  await store.assertUniqueColumn();
  const day = dayOf(now(), settings);
  let steps = await store.steps(day);
  if (!steps.length) {
    const start = planStart({ day, now: now(), settings, done: await store.doneSteps() });
    if (!await store.addStep(day, 1, 'start', start)) return `another job has just started the backup of ${day}`;
    steps = await store.steps(day);
  }
  if (steps.at(-1).stepKind === 'done') return `the backup of ${day} is finished already`;
  const start = steps[0]; // the settings may have changed since, so use the ones that this backup began with

  for (;;) {
    const files = steps.filter((step) => step.stepKind === 'file');
    const work = nextWork(start, files);
    if (!work) break;
    if (remainingMs() < MIN_LEFT_MS) return `${files.length} pages of ${day} are saved, the next job goes on`;
    const deadline = Date.now() + REQUEST_MS;
    const page = work.type === 'deleted' ? await readDeleted(crm, start, work, deadline) : await readRecords(crm, start, work, deadline);
    const no = steps.length + 1;
    const step = { module: work.module, type: work.type, count: page.rows.length, ...page.facts };
    if (page.rows.length) {
      const text = page.rows.map((row) => `${JSON.stringify(row)}\n`).join('');
      step.sha256 = createHash('sha256').update(text).digest('hex');
      step.key = `${partsPath(day)}${String(no).padStart(5, '0')}-${work.module}-${randomUUID()}.jsonl.gz`;
      await store.putFile(step.key, gzipSync(text), 'application/gzip');
    }
    if (!await store.addStep(day, no, 'file', step)) return `another job is working on ${day}`;
    steps.push({ stepKind: 'file', ...step });
    log(`${day} ${work.module}: ${step.count} ${work.type}`);
  }

  // Everything is saved. The manifest comes last: a day without one is not a backup.
  // Two jobs would write the same text here, so this can be repeated.
  const files = steps.filter((step) => step.stepKind === 'file');
  const manifest = manifestOf({ day, start, files });
  await store.putFile(manifestKey(day), Buffer.from(JSON.stringify(manifest, null, 1)), 'application/json');
  const { kind, startedMs, modulesHash } = start;
  await store.addStep(day, steps.length + 1, 'done', { kind, startedMs, modulesHash });

  const done = await store.doneSteps();
  const started = await store.startedDays();
  for (const old of daysToDelete({ day, keepDays: settings.keepDays, done, started })) {
    if (remainingMs() < MIN_LEFT_MS) break; // tomorrow's job goes on
    // The manifest first, so that a day that is half deleted is not taken for a backup.
    await store.deleteFile(manifestKey(old));
    await store.deleteFolder(partsPath(old));
    await store.deleteSteps(old);
    log(`deleted the backup of ${old}`);
  }
  const total = files.reduce((sum, file) => sum + file.count, 0);
  return `the backup of ${day} is finished (${kind}, ${total} rows in ${files.length} pages)`;
}

async function readRecords(crm, start, { module, after, full }, deadline) {
  const { records, more } = await crm.recordsAfter(module, start.modules[module], after, full ? null : crmTime(start.sinceMs), deadline);
  // The next page starts after the last ID of this one. If the order were not by ID,
  // records would be skipped and nobody would notice. So check it.
  let last = BigInt(after);
  for (const { id } of records) {
    if (!/^\d{1,30}$/.test(String(id)) || BigInt(id) <= last) throw new AppError(502, 'crm_order', `Zoho CRM sent ${module} records in an unexpected order`);
    last = BigInt(id);
  }
  if (more && !records.length) throw new AppError(502, 'crm_order', 'Zoho CRM sent an empty page and says there is more');
  return { rows: records, facts: { more, lastId: String(last), ...(records.length && { firstId: String(records[0].id) }) } };
}

async function readDeleted(crm, start, { module }, deadline) {
  const { records, tooMany } = await crm.deletedSince(module, crmTime(start.sinceMs), deadline);
  if (tooMany) return { rows: [], facts: { tooMany: true } };
  // Only what is needed. The list can shift while it is read, so an ID can come twice.
  const rows = [...new Map(records.map((r) => [String(r.id), { id: String(r.id), deleted_time: r.deleted_time || null }])).values()];
  return { rows, facts: {} };
}

module.exports = { runBackup };
