'use strict';

// The real job, the real view function and the real @zcatalyst packages, against a fake
// Catalyst and a fake Zoho CRM.

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { join } = require('node:path');
const { connect } = require('../functions/crm_backup_job/lib/catalyst');
const { createCrm } = require('../functions/crm_backup_job/lib/crm');
const { CENTRES } = require('../functions/crm_backup_job/lib/data-centres');
const { dayOf, daysToDelete } = require('../functions/crm_backup_job/lib/plan');
const { runBackup } = require('../functions/crm_backup_job/lib/run');
const { readSettings } = require('../functions/crm_backup_job/lib/settings');
const { createHandler } = require('../functions/crm_backup_view/lib/app');
const viewStore = require('../functions/crm_backup_view/lib/catalyst');
const { startFakeCatalyst, CATALYST_HEADERS } = require('./fake-catalyst');
const { startFakeCrm } = require('./fake-crm');

const ENV = { STRATUS_BUCKET: 'test-bucket', ZOHO_DC: 'us', CONNECTION_NAME: 'zoho_crm_read', TIME_ZONE: 'UTC', START_HOUR: '1', FULL_EVERY_DAYS: '7', KEEP_DAYS: '10' };
const MODULES = { Leads: ['Last_Name', 'Owner'], Deals: ['Deal_Name'] };
const KEY = 'test-view-key';
let catalyst;
let crm;
let view;
let clock;

beforeEach(async () => {
  catalyst = startFakeCatalyst();
  crm = await startFakeCrm();
  crm.modules = { Leads: [], Deals: [] };
  crm.deleted = { Leads: [], Deals: [] };
  at('2027-03-01T02:00:00Z');
  const handler = createHandler({ connect: (req) => viewStore.connect(req, 'test-bucket'), keyHash: crypto.createHash('sha256').update(KEY).digest('hex'), log: { error: () => {} } });
  view = http.createServer((req, res) => { Object.assign(req.headers, CATALYST_HEADERS); handler(req, res); });
  await new Promise((resolve) => view.listen(0, '127.0.0.1', resolve));
});
afterEach(async () => {
  assert.equal(catalyst.bug, undefined);
  catalyst.stop();
  await crm.stop();
  view.closeAllConnections();
  await new Promise((resolve) => view.close(resolve));
});

const at = (text) => { clock = Date.parse(text); };
const iso = (ms = clock) => new Date(ms).toISOString();
const id = (n) => String(100000000000000000n + BigInt(n));
const lead = (n, name = `Lead ${n}`, more = {}) => ({ id: id(n), Last_Name: name, Owner: { id: '1', name: 'Emma Example' }, Modified_Time: '2027-02-01T09:00:00Z', ...more });
function change(n, name) { Object.assign(crm.modules.Leads.find((r) => r.id === id(n)), { Last_Name: name, Modified_Time: iso() }); }
function remove(n) {
  crm.modules.Leads = crm.modules.Leads.filter((r) => r.id !== id(n));
  crm.deleted.Leads.push({ id: id(n), deleted_time: iso() });
}
// One job. `pages` is how many pages fit into its time.
async function job({ env = {}, modules = MODULES, pages = Infinity } = {}) {
  const settings = { ...readSettings({ ...ENV, ...env }, modules), crmApi: crm.url };
  const store = await connect({ catalystHeaders: CATALYST_HEADERS }, settings);
  return runBackup({
    settings, store, now: () => clock, remainingMs: () => (pages-- > 0 ? 900000 : 1000),
    crm: createCrm({ api: settings.crmApi, getHeaders: () => (settings.connection ? store.crmHeaders(settings.connection) : {}) })
  });
}
const manifest = (day) => { const file = catalyst.objects.get(`crm/manifests/${day}.json`); return file && JSON.parse(file); };
async function ask(path, body, headers = { 'x-view-key': KEY }) {
  const response = await fetch(`http://127.0.0.1:${view.address().port}${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
const lookUp = async (n, date, module = 'Leads') => (await ask('/record', { module, id: id(n), date })).body;
const coqlCalls = () => crm.calls.filter((call) => call.sql);

test('the first backup has every record of every module, page by page', async () => {
  crm.modules.Leads = Array.from({ length: 4500 }, (_, i) => lead(i + 1));
  crm.modules.Deals = [{ id: id(9001), Deal_Name: 'Big one', Modified_Time: iso() }];
  assert.match(await job(), /2027-03-01 is finished \(full, 4501 rows in 4 pages\)/);
  const { kind, follows, modules } = manifest('2027-03-01');
  assert.deepEqual([kind, follows, modules.Leads.records, modules.Leads.files.map((f) => f.count), modules.Deals.records], ['full', null, 4500, [2000, 2000, 500], 1]);
  for (const n of [1, 2000, 2001, 4500]) assert.equal((await lookUp(n, '2027-03-01')).record.Last_Name, `Lead ${n}`);
  assert.deepEqual((await lookUp(1, '2027-03-01')).record.Owner, { id: '1', name: 'Emma Example' });
  assert.equal((await lookUp(4501, '2027-03-01')).status, 'not_there');
  assert.ok(crm.calls.every((call) => call.method === 'GET' || call.path === '/crm/v8/coql'));
});

test('after that only changed and deleted records, and each day shows its own state', async () => {
  crm.modules.Leads = Array.from({ length: 50 }, (_, i) => lead(i + 1));
  await job();
  at('2027-03-01T15:00:00Z');
  change(7, 'Changed on Monday');
  remove(8);
  crm.modules.Leads.push(lead(51, 'New on Monday', { Modified_Time: iso() }));
  at('2027-03-02T02:00:00Z');
  assert.match(await job(), /finished \(changes, 3 rows/);
  assert.equal(manifest('2027-03-02').follows, '2027-03-01');
  at('2027-03-02T15:00:00Z');
  change(7, 'Changed on Tuesday');
  at('2027-03-03T02:00:00Z');
  await job();

  assert.equal((await lookUp(7, '2027-03-01')).record.Last_Name, 'Lead 7');
  assert.equal((await lookUp(7, '2027-03-02')).record.Last_Name, 'Changed on Monday');
  assert.equal((await lookUp(7, '2027-03-03')).record.Last_Name, 'Changed on Tuesday');
  assert.equal((await lookUp(7, '2027-04-01')).backup, '2027-03-03', 'the newest one before the date');
  assert.equal((await lookUp(8, '2027-03-01')).status, 'found');
  assert.deepEqual([(await lookUp(8, '2027-03-03')).status, (await lookUp(8, '2027-03-03')).saved_in], ['deleted', '2027-03-02']);
  assert.equal((await lookUp(51, '2027-03-01')).status, 'not_there');
  assert.equal((await lookUp(51, '2027-03-02')).status, 'found');
  const same = await lookUp(9, '2027-03-03');
  assert.deepEqual([same.status, same.backup, same.saved_in], ['found', '2027-03-03', '2027-03-01']);
  assert.equal((await lookUp(7, '2027-02-28')).error, 'no_backup');
});

test('a change while a backup runs is in this backup or in the next one', async () => {
  crm.modules.Leads = Array.from({ length: 30 }, (_, i) => lead(i + 1));
  crm.pageSize = 10;
  // Record 3 changes after its page was read, and record 4 is deleted.
  let done = false;
  crm.before = async () => {
    if (coqlCalls().length === 2 && !done) { done = true; clock += 60000; change(3, 'Changed meanwhile'); remove(4); }
  };
  await job();
  assert.equal(manifest('2027-03-01').modules.Leads.records, 30, 'nobody is skipped, although one before the page is gone');
  assert.equal((await lookUp(3, '2027-03-01')).record.Last_Name, 'Lead 3');
  at('2027-03-02T02:00:00Z');
  await job();
  assert.equal((await lookUp(3, '2027-03-02')).record.Last_Name, 'Changed meanwhile');
  assert.equal((await lookUp(4, '2027-03-02')).status, 'deleted');
});

test('when time runs out the next job goes on, and there is no manifest before the end', async () => {
  crm.modules.Leads = Array.from({ length: 60 }, (_, i) => lead(i + 1));
  crm.pageSize = 10;
  assert.match(await job({ pages: 2 }), /2 pages of 2027-03-01 are saved, the next job goes on/);
  assert.equal(manifest('2027-03-01'), undefined);
  assert.equal((await lookUp(1, '2027-03-01')).error, 'no_backup');
  clock += 3600000;
  await job({ pages: 3 });
  assert.equal(manifest('2027-03-01'), undefined);
  clock += 3600000;
  assert.match(await job(), /finished/);
  assert.deepEqual(manifest('2027-03-01').modules.Leads.files.map((f) => f.count), [10, 10, 10, 10, 10, 10]);
  assert.equal(coqlCalls().filter((c) => c.sql.includes('from Leads')).length, 6, 'no page is read twice');
  const calls = crm.calls.length;
  assert.match(await job(), /finished already/);
  assert.equal(crm.calls.length, calls);
});

test('a job that breaks off anywhere never leaves a half backup, and the next one repairs it', async () => {
  crm.modules.Leads = Array.from({ length: 25 }, (_, i) => lead(i + 1));
  crm.pageSize = 10;
  for (let failAt = 1; failAt < 40; failAt++) {
    catalyst.rows = [];
    catalyst.objects.clear();
    let writes = 0;
    // The write with this number fails before it is done, and everything after it too.
    catalyst.before = ({ method, path }) => ((method === 'PUT' || path.endsWith('/row')) && ++writes >= failAt ? { status: 500, body: { data: { error_code: 'INTERNAL' } } } : undefined);
    const failed = await job().then(() => false, () => true);
    const found = manifest('2027-03-01');
    if (found) assert.equal(found.modules.Leads.records, 25);
    catalyst.before = () => undefined;
    if (failed) await job();
    assert.equal(manifest('2027-03-01').modules.Leads.records, 25, `write ${failAt}`);
    assert.equal((await lookUp(25, '2027-03-01')).status, 'found');
    if (!failed) return assert.ok(failAt > 8);
  }
  return assert.fail('never finished');
});

test('two jobs at once make one backup', async () => {
  crm.modules.Leads = Array.from({ length: 95 }, (_, i) => lead(i + 1));
  crm.pageSize = 10;
  const first = await Promise.all([job({ pages: 2 }), job({ pages: 2 }), job({ pages: 2 })]);
  assert.equal(first.filter((o) => /another job has just started/.test(o)).length, 2, first.join());
  // Now the day has begun, and all three want to add the next page.
  const outcomes = await Promise.all([job(), job(), job()]);
  assert.equal(outcomes.filter((o) => /another job is working/.test(o)).length, 2, outcomes.join());
  if (!manifest('2027-03-01')) await job();
  const { files, records } = manifest('2027-03-01').modules.Leads;
  assert.equal(records, 95);
  assert.deepEqual(files.map((f) => f.first_id), Array.from({ length: 10 }, (_, i) => id(i * 10 + 1)));
  assert.equal(catalyst.rows.filter((r) => r.step_kind === 'start').length, 1);
  // The manifest names the files in the rows, not the ones of a job that came second.
  const saved = new Set(catalyst.rows.map((r) => JSON.parse(r.step_json).key));
  assert.ok(files.every((f) => saved.has(f.key)));
  assert.equal(new Set(catalyst.rows.map((r) => r.step_key)).size, catalyst.rows.length);
});

test('an answer that gets lost after the insert does not stop the job', async () => {
  crm.modules.Leads = [lead(1)];
  let left = 1;
  catalyst.before = ({ path }) => (path.endsWith('/row') && left-- > 0 ? { after: { drop: true } } : undefined);
  assert.match(await job(), /finished/);
});

test('a full copy comes back every FULL_EVERY_DAYS days, and when modules.json changes', async () => {
  crm.modules.Leads = [lead(1), lead(2)];
  await job();
  const kinds = [];
  for (let day = 2; day <= 9; day++) {
    at(`2027-03-0${day}T02:00:00Z`);
    // Gone, and not in the list of deleted records either.
    if (day === 5) crm.modules.Leads.pop();
    await job();
    kinds.push(manifest(`2027-03-0${day}`).kind);
  }
  assert.deepEqual(kinds, ['changes', 'changes', 'changes', 'changes', 'changes', 'changes', 'full', 'changes']);
  assert.equal((await lookUp(2, '2027-03-07')).status, 'found', 'CRM never told us');
  assert.equal((await lookUp(2, '2027-03-08')).status, 'not_there', 'the full copy repairs it');
  at('2027-03-10T02:00:00Z');
  await job({ modules: { ...MODULES, Leads: ['Last_Name'] } });
  assert.equal(manifest('2027-03-10').kind, 'full');
});

test('a day without a backup is no gap: the next one starts where the last finished one did', async () => {
  crm.modules.Leads = Array.from({ length: 30 }, (_, i) => lead(i + 1));
  await job();
  at('2027-03-02T12:00:00Z');
  change(5, 'Changed on Tuesday');
  at('2027-03-03T02:00:00Z');
  await job({ pages: 1 }); // never finished
  at('2027-03-04T02:00:00Z');
  await job();
  assert.equal(manifest('2027-03-03'), undefined);
  assert.equal(manifest('2027-03-04').follows, '2027-03-01');
  assert.equal((await lookUp(5, '2027-03-04')).record.Last_Name, 'Changed on Tuesday');
  assert.equal((await lookUp(5, '2027-03-03')).record.Last_Name, 'Lead 5', 'the unfinished day is not used');
});

test('a record that was deleted and restored is there', async () => {
  crm.modules.Leads = [lead(1)];
  await job();
  at('2027-03-01T10:00:00Z');
  crm.deleted.Leads.push({ id: id(1), deleted_time: iso() });
  change(1, 'Restored');
  at('2027-03-02T02:00:00Z');
  await job();
  assert.equal((await lookUp(1, '2027-03-02')).record.Last_Name, 'Restored');
});

test('up to 2000 deletions are listed. With more, this module is read completely', async () => {
  crm.modules.Leads = Array.from({ length: 10 }, (_, i) => lead(i + 1));
  crm.modules.Deals = [{ id: id(500), Deal_Name: 'x', Modified_Time: '2027-02-01T09:00:00Z' }];
  await job();
  at('2027-03-01T10:00:00Z');
  crm.deleted.Leads = Array.from({ length: 2000 }, (_, i) => ({ id: id(10000 + i), deleted_time: iso() }));
  at('2027-03-02T02:00:00Z');
  await job();
  assert.deepEqual([manifest('2027-03-02').modules.Leads.kind, manifest('2027-03-02').modules.Leads.deleted], ['changes', 2000]);
  at('2027-03-02T10:00:00Z');
  crm.deleted.Leads = Array.from({ length: 2001 }, (_, i) => ({ id: id(20000 + i), deleted_time: iso() }));
  crm.modules.Leads.pop();
  at('2027-03-03T02:00:00Z');
  await job();
  const { modules } = manifest('2027-03-03');
  assert.deepEqual([modules.Leads.kind, modules.Leads.records, modules.Deals.kind, modules.Deals.records], ['full', 9, 'changes', 0]);
  assert.equal((await lookUp(10, '2027-03-03')).status, 'not_there');
  assert.equal((await lookUp(500, '2027-03-03', 'Deals')).status, 'found');
});

test('old backups go, but never the full one that a kept one needs', async () => {
  crm.modules.Leads = [lead(1), lead(2)];
  for (let i = 0; i < 24; i++) {
    at(iso(Date.parse('2027-03-01T02:00:00Z') + i * 86400000));
    await job(); // full on 1, 8, 15 and 22 March
    const first = [...catalyst.objects.keys()].filter((k) => k.startsWith('crm/manifests/')).sort()[0].slice(14, 24);
    // 10 days back is before the full one of 8 March until 18 March.
    assert.equal(first, i < 17 ? '2027-03-01' : '2027-03-08', iso());
  }
  assert.ok([...catalyst.objects.keys()].every((k) => !/2027-03-0[1-7]/.test(k)));
  assert.ok(catalyst.rows.every((r) => r.run_day >= '2027-03-08'));
  for (let day = 14; day <= 24; day++) assert.equal((await lookUp(1, `2027-03-${day}`)).record.Last_Name, 'Lead 1');
  assert.deepEqual(daysToDelete({ day: '2027-03-20', keepDays: 5, done: [{ day: '2027-03-19', kind: 'full' }, { day: '2027-03-02', kind: 'changes' }], started: ['2027-03-02'] }), []);
});

test('a change from just before the start of the last backup is read again, in case two clocks differ', async () => {
  crm.modules.Leads = [lead(1), lead(2)];
  await job();
  at('2027-03-01T01:52:00Z'); // 8 minutes before that backup started, but CRM shows it only afterwards
  change(1, 'Late');
  at('2027-03-02T02:00:00Z');
  await job();
  assert.equal((await lookUp(1, '2027-03-02')).record.Last_Name, 'Late');
});

test('if deleting an old backup breaks off, its manifest is gone already and the next day goes on', async () => {
  crm.modules.Leads = [lead(1)];
  const run = (day) => { at(`2027-03-${String(day).padStart(2, '0')}T02:00:00Z`); return job(); };
  for (let day = 1; day <= 17; day++) await run(day);
  catalyst.before = ({ method, path }) => (method === 'DELETE' && /prefix/.test(path) ? { status: 500, body: { data: { error_code: 'INTERNAL' } } } : undefined);
  await assert.rejects(run(18));
  assert.ok(manifest('2027-03-18'), 'the new backup is complete');
  assert.equal(manifest('2027-03-01'), undefined);
  assert.ok([...catalyst.objects.keys()].some((k) => k.startsWith('crm/parts/2027-03-01/')));
  catalyst.before = () => undefined;
  await run(19);
  assert.ok([...catalyst.objects.keys()].every((k) => !/2027-03-0[1-7]/.test(k)));
});

test('the day changes at the start hour in the time zone of the team', () => {
  const day = (text, zone, startHour) => dayOf(Date.parse(text), { zone, startHour });
  assert.equal(day('2027-03-01T19:29:00Z', 'Asia/Kolkata', 1), '2027-03-01'); // 00:59 in India
  assert.equal(day('2027-03-01T19:30:00Z', 'Asia/Kolkata', 1), '2027-03-02'); // 01:00
  assert.equal(day('2027-03-01T23:59:00Z', 'UTC', 0), '2027-03-01');
});

test('Zoho CRM refuses, is over its limit or sends nonsense: the job fails and saves no manifest', async () => {
  crm.modules.Leads = Array.from({ length: 25 }, (_, i) => lead(i + 1));
  crm.pageSize = 10;
  for (const [status, code, expected] of [[401, 'INVALID_TOKEN', 'crm_refused'], [403, 'NO_PERMISSION', 'crm_refused'], [401, 'OAUTH_SCOPE_MISMATCH', 'crm_refused'], [429, 'TOO_MANY_REQUESTS', 'crm_limit'], [400, 'INVALID_QUERY', 'crm_failed'], [500, 'INTERNAL_ERROR', 'crm_failed']]) {
    crm.before = async () => ({ status, code });
    await assert.rejects(job(), { code: expected });
  }
  assert.equal(manifest('2027-03-01'), undefined);
  crm.before = async () => undefined;
  crm.reverse = true; // not in the order of the IDs, so the next page would skip some
  await assert.rejects(job(), { code: 'crm_order' });
  crm.reverse = false;
  crm.modules.Leads[3].id = '7\' or 1=1';
  await assert.rejects(job());
  catalyst.token = '';
  await assert.rejects(job(), { code: 'bad_connection' });
  catalyst.token = 'x\ny';
  await assert.rejects(job(), { code: 'bad_connection' });
});

test('a token that stops working is fetched again once', async () => {
  crm.modules.Leads = [lead(1)];
  let first = true;
  crm.before = async () => { if (first) { first = false; return { status: 401, code: 'INVALID_TOKEN' }; } return undefined; };
  assert.match(await job(), /finished/);
});

test('with CRM_API_URL no token is asked for or sent', async () => {
  crm.token = '';
  crm.modules.Leads = [lead(1)];
  await job({ env: { CRM_API_URL: crm.url } });
  assert.ok(crm.calls.length && crm.calls.every((call) => call.authorization === undefined));
  assert.ok(!catalyst.log.some((call) => /connection/.test(call.path)));
});

test('nothing is read or saved if step_key is not unique', async () => {
  catalyst.unique = false;
  await assert.rejects(job(), { code: 'bad_table' });
  assert.deepEqual([crm.calls.length, catalyst.rows.length, catalyst.objects.size], [0, 0, 0]);
});

test('settings are checked before anything starts', () => {
  const settings = readSettings(ENV, MODULES);
  assert.equal(settings.crmApi, CENTRES.us.api);
  assert.equal(readSettings({ ...ENV, ZOHO_DC: 'in' }, MODULES).crmApi, 'https://www.zohoapis.in');
  readSettings(ENV, require('../functions/crm_backup_job/modules.json'));
  readSettings({ ...require('../functions/crm_backup_job/catalyst-config.example.json').deployment.env_variables }, MODULES);
  for (const env of [{ STRATUS_BUCKET: '' }, { ZOHO_DC: 'mars' }, { ZOHO_DC: undefined }, { CONNECTION_NAME: '' }, { TIME_ZONE: 'Mars/Base' }, { TIME_ZONE: undefined }, { START_HOUR: '24' }, { KEEP_DAYS: '0' }, { FULL_EVERY_DAYS: 'x' }, { CRM_API_URL: 'http://example.com' }]) {
    assert.throws(() => readSettings({ ...ENV, ...env }, MODULES), { code: 'bad_config' }, JSON.stringify(env));
  }
  for (const modules of [{}, { 'Leads where id > 0': ['x'] }, { Leads: [] }, { Leads: ['Last_Name from Users'] }, { Leads: ["a'b"] }]) {
    assert.throws(() => readSettings(ENV, modules), { code: 'bad_config' }, JSON.stringify(modules));
  }
});

test('the view needs its key, checks its input and notices a damaged file', async () => {
  crm.modules.Leads = [lead(1)];
  await job();
  const good = { module: 'Leads', id: id(1), date: '2027-03-01' };
  for (const headers of [{}, { 'x-view-key': 'wrong' }]) {
    assert.equal((await ask('/record', good, headers)).status, 401);
    assert.equal((await ask('/backups', undefined, headers)).status, 401);
  }
  for (const more of [{ module: '../x' }, { id: 5 }, { id: 'x' }, { date: 'today' }, { date: '2027-13-01' }]) assert.equal((await ask('/record', { ...good, ...more })).status, 400, JSON.stringify(more));
  assert.equal((await ask('/record', { ...good, module: 'Accounts' })).body.error, 'no_module');
  const [{ key }] = manifest('2027-03-01').modules.Leads.files;
  catalyst.objects.set(key, Buffer.from('{"id":"100000000000000001","Last_Name":"Wrong"}\n'));
  assert.deepEqual([(await ask('/record', good)).status, (await ask('/record', good)).body.error], [500, 'damaged_file']);
});

test('the list of backups, also when the bucket needs several pages for it', async () => {
  for (const day of [1, 2, 3]) { at(`2027-03-0${day}T02:00:00Z`); await job(); }
  catalyst.listSize = 1;
  assert.deepEqual((await ask('/backups')).body.days, ['2027-03-03', '2027-03-02', '2027-03-01']);
});

test('npm run restore-view prints the record', async () => {
  crm.modules.Leads = [lead(1, 'Example')];
  await job();
  const { stdout } = await new Promise((resolve, reject) => {
    execFile(process.execPath, [join(__dirname, '../dev/restore-view.js'), 'Leads', id(1), '2027-03-05'],
      { env: { ...process.env, VIEW_URL: `http://127.0.0.1:${view.address().port}`, VIEW_KEY: KEY } }, (err, out, errors) => (err ? reject(new Error(errors)) : resolve({ stdout: out })));
  });
  assert.match(stdout, /from the backup of 2027-03-01/);
  assert.match(stdout, /Last_Name: Example/);
  assert.match(stdout, /Owner: \{"id":"1","name":"Emma Example"\}/);
});

test('the job function closes with success or failure, and logs no token', async (t) => {
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(line));
  t.mock.method(console, 'error', (...parts) => lines.push(parts.join(' ')));
  crm.modules = { Leads: [], Contacts: [], Deals: [] };
  const run = async (env) => {
    const before = { ...process.env };
    Object.assign(process.env, ENV, env);
    let closed;
    try {
      await require('../functions/crm_backup_job')({}, {
        catalystHeaders: CATALYST_HEADERS, getRemainingExecutionTimeMs: () => 900000, closeWithSuccess: () => { closed = 'success'; }, closeWithFailure: () => { closed = 'failure'; }
      });
    } finally {
      for (const name of [...Object.keys(ENV), ...Object.keys(env)]) if (!(name in before)) delete process.env[name];
    }
    return closed;
  };
  crm.token = '';
  assert.equal(await run({ CRM_API_URL: crm.url }), 'success', lines.join());
  assert.equal(await run({ ZOHO_DC: 'mars' }), 'failure');
  assert.match(lines.at(-1), /ZOHO_DC must be one of/);
  catalyst.before = () => ({ status: 500, body: { data: { error_code: 'X', message: '1000.secret' } } });
  assert.equal(await run({ CRM_API_URL: crm.url }), 'failure');
  assert.doesNotMatch(lines.join(), /1000\.|test-admin-token/);
});

test('repo rules: the app goes into every service class, exact versions, no writes to CRM', () => {
  const root = join(__dirname, '../functions');
  const files = fs.readdirSync(root).flatMap((name) => fs.readdirSync(join(root, name, 'lib')).map((file) => fs.readFileSync(join(root, name, 'lib', file), 'utf8'))).join('\n');
  const made = files.match(/new (Datastore|Stratus|Connections)\([^)]*\)/g);
  assert.ok(made.length === 4 && made.every((text) => text.endsWith('(app)')));
  assert.ok([...files.matchAll(/zcAuth\.init\(([^)]*)\)/g)].every((m) => m[1].includes('scope:')));
  assert.doesNotMatch(files, /'(PUT|PATCH|DELETE)'/);
  for (const name of fs.readdirSync(root)) {
    for (const [dependency, version] of Object.entries(require(`../functions/${name}/package.json`).dependencies)) assert.equal(require('../package.json').devDependencies[dependency], version);
  }
  assert.equal(fs.readFileSync(join(root, 'crm_backup_job/lib/errors.js'), 'utf8'), fs.readFileSync(join(root, 'crm_backup_view/lib/errors.js'), 'utf8'));
});
