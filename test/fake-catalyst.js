'use strict';

// Answers the REST calls that the real @zcatalyst packages make, from memory. It copies:
// the unique column, texts that are cut at 10,000 characters, 300 rows for each SELECT and
// DELETE, rows in no useful order, and one bucket. It is not proof of how the live service behaves.

const { installFakeHttps, CATALYST_HEADERS } = require('./fake-https');

function startFakeCatalyst({ token = '1000.faketoken.1' } = {}) {
  const fake = { rows: [], objects: new Map(), unique: true, token, before: () => undefined, log: [] };
  const data = (body) => ({ body: { data: body } });
  const fail = (status, code) => ({ status, body: { data: { error_code: code, message: code } } });

  function matching(where) {
    return fake.rows.filter((row) => where.split(' AND ').every((part) => {
      const [, column, sign, value] = /^(\w+) (=|>) '([^']*)'$/.exec(part) || [];
      if (!column) throw new Error(`The fake cannot run: ${part}`);
      return sign === '=' ? row[column] === value : row[column] > value;
    }));
  }
  function query(sql) {
    const removal = /^DELETE FROM CrmBackupSteps WHERE (.+)$/.exec(sql);
    if (removal) {
      const gone = new Set(matching(removal[1]).slice(0, 300));
      fake.rows = fake.rows.filter((row) => !gone.has(row));
      return data([{ CrmBackupSteps: { DELETED_ROWS_COUNT: String(gone.size) } }]);
    }
    const [, columns, where, order, limit] = /^SELECT (.+) FROM CrmBackupSteps WHERE (.+?)( ORDER BY step_key ASC)? LIMIT 1,(\d+)$/.exec(sql) || [];
    if (!columns || Number(limit) > 300) throw new Error(`The fake cannot run: ${sql}`);
    const rows = matching(where).reverse();
    if (order) rows.sort((a, b) => (a.step_key < b.step_key ? -1 : 1));
    return data(rows.slice(0, Number(limit)).map((row) => ({ CrmBackupSteps: Object.fromEntries(columns.split(', ').map((c) => [c, row[c]])) })));
  }

  function respond(call) {
    const { method, path, query: q, body } = call;
    fake.log.push(call);
    const injected = fake.before(call);
    if (injected && !injected.after) return injected;
    const reply = run(method, path, q, body, call);
    return injected?.after || reply;
  }
  function run(method, path, q, body, call) {
    const key = decodeURIComponent(q.object_key || path.replace('/_signed/', ''));
    if (path.endsWith('/query')) return query(JSON.parse(body).query);
    if (path.endsWith('/table/CrmBackupSteps/column')) return data([{ column_name: 'step_key', is_unique: fake.unique }]);
    if (path.endsWith('/table/CrmBackupSteps/row')) {
      const [row] = JSON.parse(body);
      if (fake.unique && fake.rows.some((other) => other.step_key === row.step_key)) return fail(409, 'DUPLICATE_VALUE');
      fake.rows.push({ ...row, step_json: row.step_json.slice(0, 10000) });
      return data([row]);
    }
    if (path.endsWith('/bucket/signature')) return data({ signature: 'sig=abc', expiry_time: Date.now() + 600000 });
    if (path.endsWith('/bucket/objects')) {
      const keys = [...fake.objects.keys()].filter((k) => k.startsWith(q.prefix)).sort();
      const from = Number(q.continuation_token || 0);
      const size = Math.min(Number(q.max_keys || 1000), fake.listSize || 1000);
      const more = keys.length > from + size;
      return data({ key_count: keys.length, is_truncated: String(more), ...(more && { next_continuation_token: String(from + size) }), contents: keys.slice(from, from + size).map((k) => ({ key: k, size: fake.objects.get(k).length })) });
    }
    if (path.endsWith('/bucket/object/prefix')) {
      for (const k of fake.objects.keys()) if (k.startsWith(q.prefix)) fake.objects.delete(k);
      return data({ path: q.prefix });
    }
    if (path.endsWith('/bucket/object') && method === 'PUT') {
      for (const object of JSON.parse(body).objects) {
        if (!fake.objects.delete(object.key)) return fail(400, 'INVALID_INPUT');
      }
      return data({ message: 'ok' });
    }
    if (/connection/.test(path)) return fake.token ? data({ headers: { Authorization: `Zoho-oauthtoken ${fake.token}` }, parameters: {} }) : fail(404, 'INVALID_CONNECTION');
    if (method === 'PUT') { fake.objects.set(key, call.body); return { body: Buffer.alloc(0) }; }
    if (method === 'HEAD') return { status: fake.objects.has(key) ? 200 : 404 };
    if (method === 'GET') return fake.objects.has(key) ? { body: fake.objects.get(key) } : { status: 404, body: { code: 'key_not_found' } };
    throw new Error(`Unexpected call: ${method} ${path}`);
  }

  const { restore } = installFakeHttps((call) => {
    try { return respond(call); } catch (err) { fake.bug = err; return fail(500, 'FAKE_BUG'); }
  });
  fake.stop = restore;
  return fake;
}

module.exports = { startFakeCatalyst, CATALYST_HEADERS };
