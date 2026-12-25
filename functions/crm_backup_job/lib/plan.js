'use strict';

// Decides what a backup consists of and what comes next. No I/O.

const OVERLAP_MS = 10 * 60 * 1000; // read this much twice, in case two clocks differ
const DAY_MS = 86400000;

// The day that a backup belongs to. It changes at the start hour, not at midnight, so a
// backup has 24 hours to finish.
function dayOf(ms, { zone, startHour }) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(ms - startHour * 3600000);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

// CRM wants a time with an offset and no milliseconds.
const crmTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');

// The first step of a backup. `done` has the last steps of the finished backups, newest first.
function planStart({ day, now, settings, done }) {
  const last = done.find((step) => step.day < day);
  const lastFull = done.find((step) => step.day < day && step.kind === 'full');
  const full = !last || !lastFull || last.modulesHash !== settings.modulesHash || daysBetween(lastFull.day, day) >= settings.fullEveryDays;
  return {
    kind: full ? 'full' : 'changes', startedMs: now, modulesHash: settings.modulesHash, modules: settings.modules,
    ...(!full && { follows: last.day, sinceMs: last.startedMs - OVERLAP_MS })
  };
}

// What to do next, worked out from the steps that are saved. So a job that starts in
// the middle goes on where the last one stopped.
function nextWork(start, files) {
  for (const module of Object.keys(start.modules)) {
    const own = files.filter((file) => file.module === module);
    const deleted = own.find((file) => file.type === 'deleted');
    if (start.kind === 'changes' && !deleted) return { module, type: 'deleted' };
    const last = own.filter((file) => file.type === 'records').at(-1);
    if (!last || last.more) return { module, type: 'records', after: last?.lastId || '0', full: moduleKind(start, deleted) === 'full' };
  }
  return null;
}
// Too many deletions for one list: this module is read completely instead.
const moduleKind = (start, deleted) => (start.kind === 'full' || deleted?.tooMany ? 'full' : 'changes');

function manifestOf({ day, start, files }) {
  return {
    format: 1, day, kind: start.kind, follows: start.follows || null, started_at: new Date(start.startedMs).toISOString(),
    modules: Object.fromEntries(Object.entries(start.modules).map(([module, fields]) => {
      const own = files.filter((file) => file.module === module);
      const count = (type) => own.filter((file) => file.type === type).reduce((sum, file) => sum + file.count, 0);
      return [module, {
        kind: moduleKind(start, own.find((file) => file.type === 'deleted')), fields, records: count('records'), deleted: count('deleted'),
        files: own.filter((file) => file.key).map(({ type, key, count: n, sha256, firstId, lastId }) => ({ type, key, count: n, sha256, ...(type === 'records' && { first_id: firstId, last_id: lastId }) }))
      }];
    }))
  };
}

// A backup with only changes needs the full one before it. So everything from the
// newest full backup that is old enough stays, and only what is before it can go.
function daysToDelete({ day, keepDays, done, started }) {
  const base = done.find((step) => step.kind === 'full' && daysBetween(step.day, day) >= keepDays);
  return base ? started.filter((other) => other < base.day).sort() : [];
}

module.exports = { dayOf, crmTime, planStart, nextWork, manifestOf, daysToDelete };
