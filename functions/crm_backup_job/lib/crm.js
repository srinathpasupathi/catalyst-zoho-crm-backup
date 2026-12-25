'use strict';

const { AppError } = require('./errors');

const PAGE = 2000; // the most records that one query returns by default
const DELETED_PAGE = 200;
const MAX_DELETED_PAGES = 10;

// Read-only access to Zoho CRM. There is no function here that creates, changes, merges or
// deletes. The one POST is the Query API, which takes its SELECT in the request body.
//
// `getHeaders()` returns the Authorization header from Catalyst Connections.
// `deadline` is a time in milliseconds. No request and no wait for a token runs past it.
function createCrm({ api, getHeaders }) {
  let headers = null;

  // SDK calls have no timeout of their own, so the wait for the token ends here too.
  async function getHeadersInTime(deadline) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new AppError(504, 'too_slow', 'Getting the token took too long')), Math.max(deadline - Date.now(), 0));
    });
    return Promise.race([getHeaders(), timeout]).finally(() => clearTimeout(timer));
  }

  async function send(method, path, deadline, body, extra) {
    headers ??= await getHeadersInTime(deadline);
    let reply = await request(method, path, deadline, body, extra);
    // A token can stop working early. Get the headers again and try once more.
    // A missing scope is a 401 too, but a new token won't fix that.
    if (reply.status === 401 && reply.code !== 'OAUTH_SCOPE_MISMATCH') {
      headers = await getHeadersInTime(deadline);
      reply = await request(method, path, deadline, body, extra);
    }
    if (reply.status === 204 || reply.status === 304) return { data: [] }; // nothing found
    if (reply.status === 200 && Array.isArray(reply.body?.data)) return reply.body;
    if (reply.status === 401 || reply.status === 403) {
      throw new AppError(502, 'crm_refused', `Zoho CRM refused the token (${reply.code}). Check the scopes and ZOHO_DC`);
    }
    if (reply.status === 429) throw new AppError(503, 'crm_limit', 'Zoho CRM is over its API limit. The next job goes on');
    throw new AppError(502, 'crm_failed', `Zoho CRM answered ${reply.status} (${reply.code})`);
  }

  async function request(method, path, deadline, body, extra) {
    const left = deadline - Date.now();
    if (left <= 0) throw new AppError(504, 'too_slow', 'Zoho CRM took too long');
    try {
      const response = await fetch(api + path, {
        method,
        headers: { ...headers, ...extra, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(left)
      });
      const text = await response.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON, or empty */ }
      const code = /^[A-Z_]{1,60}$/.test(String(json?.code)) ? json.code : 'no code';
      return { status: response.status, code, body: json };
    } catch (err) {
      // The original error isn't passed on: it can quote a header.
      if (err?.name === 'TimeoutError') throw new AppError(504, 'too_slow', 'Zoho CRM took too long');
      throw new AppError(502, 'crm_unreachable', 'No answer from Zoho CRM');
    }
  }

  return {
    // One page of a module in the order of the record IDs, starting after the ID `after`.
    // Unlike a page number, "after this ID" still means the same when records are added or
    // deleted meanwhile, and unlike a page token it does not run out before the next job.
    // The names were checked in settings.js, and the ID in run.js.
    // https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html
    async recordsAfter(module, fields, after, since, deadline) {
      const columns = [...new Set(['id', 'Modified_Time', ...fields])].join(', ');
      const where = since ? `(id > ${after} and Modified_Time >= '${since}')` : `id > ${after}`;
      const select_query = `select ${columns} from ${module} where ${where} order by id asc limit 0, ${PAGE}`;
      const { data, info } = await send('POST', '/crm/v8/coql', deadline, { select_query });
      return { records: data, more: info?.more_records === true };
    },

    // https://www.zoho.com/crm/developer/docs/api/v8/get-deleted-records.html
    async deletedSince(module, since, deadline) {
      const records = [];
      for (let page = 1; page <= MAX_DELETED_PAGES; page++) {
        const { data, info } = await send('GET', `/crm/v8/${module}/deleted?type=all&page=${page}&per_page=${DELETED_PAGE}`, deadline, undefined, { 'If-Modified-Since': since });
        records.push(...data);
        if (info?.more_records !== true) return { records, tooMany: false };
      }
      return { records: [], tooMany: true };
    }
  };
}

module.exports = { createCrm };
