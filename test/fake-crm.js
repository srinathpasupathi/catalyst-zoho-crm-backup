'use strict';

// A fake Zoho CRM on 127.0.0.1 with the two read-only calls that the job makes: the Query API
// and the list of deleted records. It follows the public docs and refuses everything else.
// All records are made up.

const http = require('node:http');

async function startFakeCrm() {
  const fake = { modules: {}, deleted: {}, calls: [], token: '1000.faketoken.1', pageSize: 2000, before: async () => undefined };
  const refuse = (status, code) => { throw Object.assign(new Error(code), { status, code }); };

  function coql(sql) {
    const m = /^select ([\w., ]+) from (\w+) where (?:id > (\d+)|\(id > (\d+) and Modified_Time >= '(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00)'\)) order by id asc limit 0, (\d+)$/.exec(sql);
    if (!m) refuse(400, 'INVALID_QUERY');
    const [, columns, module, a, b, since, limit] = m;
    if (!fake.modules[module] || Number(limit) > 2000) refuse(400, 'INVALID_QUERY');
    const all = fake.modules[module].filter((r) => BigInt(r.id) > BigInt(a || b) && (!since || Date.parse(r.Modified_Time) >= Date.parse(since)))
      .sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1));
    const page = all.slice(0, Math.min(Number(limit), fake.pageSize));
    if (fake.reverse) page.reverse();
    return { data: page.map((r) => Object.fromEntries(columns.split(', ').map((c) => [c, r[c] ?? null]))), info: { count: page.length, more_records: all.length > page.length } };
  }
  function deleted(module, url, since) {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/.test(since || '') || url.searchParams.get('per_page') !== '200') refuse(400, 'INVALID_DATA');
    const all = (fake.deleted[module] || []).filter((r) => Date.parse(r.deleted_time) >= Date.parse(since));
    const page = Number(url.searchParams.get('page'));
    return { data: all.slice((page - 1) * 200, page * 200).map((r) => ({ ...r, display_name: 'Example', type: 'recycle' })), info: { page, more_records: all.length > page * 200 } };
  }

  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url, 'http://local');
    const call = { method: req.method, path: url.pathname, sql: text && JSON.parse(text).select_query, authorization: req.headers.authorization };
    fake.calls.push(call);
    let status = 200;
    let reply;
    try {
      const injected = await fake.before(call);
      if (injected) refuse(injected.status, injected.code);
      if (fake.token && req.headers.authorization !== `Zoho-oauthtoken ${fake.token}`) refuse(401, 'INVALID_TOKEN');
      const module = /^\/crm\/v8\/(\w+)\/deleted$/.exec(url.pathname)?.[1];
      if (req.method === 'POST' && url.pathname === '/crm/v8/coql') reply = coql(call.sql);
      else if (req.method === 'GET' && module) reply = deleted(module, url, req.headers['if-modified-since']);
      else refuse(404, 'INVALID_URL_PATTERN');
      if (!reply.data.length) { status = 204; reply = undefined; }
    } catch (err) {
      status = err.status || 500;
      reply = { code: err.code || 'FAKE_BUG', status: 'error' };
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(reply && JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  return fake;
}

module.exports = { startFakeCrm };
