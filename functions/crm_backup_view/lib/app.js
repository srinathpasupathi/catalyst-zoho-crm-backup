'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const { AppError, safeToLog } = require('./errors');
const { recordOn, listBackups } = require('./view');

const MAX_BODY = 2000;
const bad = (message) => new AppError(400, 'invalid_input', message);

function createHandler({ connect, keyHash, log = console }) {
  return async (req, res) => {
    try {
      const path = new URL(req.url, 'http://local').pathname.replace(/\/+$/, '');
      assertKey(req, keyHash);
      if (req.method === 'GET' && path === '/backups') return send(res, 200, await listBackups(await connect(req)));
      if (req.method === 'POST' && path === '/record') {
        // In the body, because Catalyst can rewrite a query string.
        const { module, id, date } = await readJson(req);
        if (!/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(module)) throw bad('module must be a module API name such as Leads');
        if (typeof id !== 'string' || !/^\d{1,30}$/.test(id)) throw bad('id must be a record ID, as text');
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw bad('date must be a day such as 2027-03-01');
        return send(res, 200, await recordOn({ store: await connect(req), module, id, date }));
      }
      throw new AppError(404, 'not_found', 'Use GET /backups or POST /record');
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message });
      log.error('crm_backup_view failed', JSON.stringify(safeToLog(err)));
      if (err?.statusCode === 429) return send(res, 503, { error: 'busy', message: 'Too many requests at the moment. Try again.' });
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. The function log has the code.' });
    }
  };
}

function assertKey(req, keyHash) {
  if (!/^[0-9a-f]{64}$/.test(keyHash || '')) throw new AppError(503, 'not_configured', 'VIEW_KEY_HASH is not set');
  const given = createHash('sha256').update(String(req.headers['x-view-key'] || '')).digest();
  if (!timingSafeEqual(given, Buffer.from(keyHash, 'hex'))) throw new AppError(401, 'unauthorized', 'Wrong or missing view key');
}
async function readJson(req) {
  let text = '';
  for await (const chunk of req) if (text.length <= MAX_BODY) text += chunk;
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch { /* below */ }
  throw bad('Send a JSON object');
}
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
