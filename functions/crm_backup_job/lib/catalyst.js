'use strict';

// The only file of this function that uses the Catalyst SDK.

const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { zcAuth } = require('@zcatalyst/auth');
const { Connections } = require('@zcatalyst/connections');
const { Datastore } = require('@zcatalyst/datastore');
const { Stratus } = require('@zcatalyst/stratus');
const { AppError, safeToLog } = require('./errors');

const TABLE = 'CrmBackupSteps';
const PAGE = 300; // the most rows ZCQL returns by default

const stepKey = (day, no) => `${dayText(day)}.${String(no).padStart(5, '0')}`;
function dayText(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('Refused to put this value in a query');
  return day;
}

async function connect(context, { bucket: bucketName }) {
  // Admin scope, because a job has no signed-in user.
  const app = await zcAuth.init(context, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const bucket = new Stratus(app).bucket(bucketName);
  const query = async (zcql) => ((await datastore.executeZCQLQuery(zcql)) || []).map((row) => row[TABLE]);

  // Reads on after the last key, so it does not matter if rows come or go meanwhile.
  async function readAll(where, columns = 'step_key, run_day, step_kind, step_json') {
    const rows = [];
    for (let after = '0'; ;) {
      const page = await query(`SELECT ${columns} FROM ${TABLE} WHERE ${where} AND step_key > '${after}' ORDER BY step_key ASC LIMIT 1,${PAGE}`);
      rows.push(...page);
      if (page.length < PAGE) return rows;
      after = page.at(-1).step_key;
    }
  }
  const toStep = (row) => ({ ...JSON.parse(row.step_json), day: row.run_day, stepKind: row.step_kind });

  return {
    async assertUniqueColumn() {
      const column = (await datastore.table(TABLE).getAllColumns()).find((c) => c.column_name === 'step_key');
      if (!column || String(column.is_unique) !== 'true') throw new AppError(500, 'bad_table', `${TABLE}.step_key must exist and have "Is Unique" ticked`);
    },

    /** Returns false if another job has added this number already. */
    async addStep(day, no, kind, data) {
      const token = randomUUID();
      const row = { step_key: stepKey(day, no), run_day: day, step_kind: kind, step_token: token, step_json: JSON.stringify(data) };
      // A Text column has a maximum length, and half a step would be useless. So check it here.
      if (row.step_json.length > 10000) throw new Error('This step is too long for one row');
      try {
        await datastore.table(TABLE).insertRow(row);
        return true;
      } catch (err) {
        // The SDK repeats an insert after a connection error, so the duplicate can be our own row.
        const [saved] = await query(`SELECT step_token FROM ${TABLE} WHERE step_key = '${row.step_key}' LIMIT 1,1`);
        if (!saved) throw err;
        return saved.step_token === token;
      }
    },
    steps: async (day) => (await readAll(`run_day = '${dayText(day)}'`)).map(toStep),
    // Newest first.
    doneSteps: async () => (await readAll("step_kind = 'done'")).map(toStep).reverse(),
    startedDays: async () => (await readAll("step_kind = 'start'", 'step_key, run_day')).map((row) => row.run_day),
    // The first step goes last: as long as it is there, the next job finds this day again.
    async deleteSteps(day) {
      for (const kind of ['done', 'file', 'start']) {
        for (let left = true; left;) {
          await query(`DELETE FROM ${TABLE} WHERE run_day = '${dayText(day)}' AND step_kind = '${kind}'`); // by default up to 300 rows
          left = (await query(`SELECT step_key FROM ${TABLE} WHERE run_day = '${day}' AND step_kind = '${kind}' LIMIT 1,1`)).length > 0;
        }
      }
    },

    putFile: (key, body, contentType) => bucket.putObject(key, Readable.from([body]), { contentType, contentLength: String(body.length), overwrite: 'true' }),
    // Stratus answers 400 or 404 for a file that is not there, for example after an earlier try.
    async deleteFile(key) {
      try {
        await bucket.deleteObject(key);
      } catch (err) {
        if (await bucket.headObject(key)) throw err;
      }
    },
    async deleteFolder(path) {
      try {
        await bucket.deletePath(path);
      } catch (err) {
        if ((await bucket.listPagedObjects({ prefix: path, maxKeys: '1' })).contents.length) throw err;
      }
    },

    // Connections looks after the token. Never log or return what this gives you.
    async crmHeaders(name) {
      let headers;
      try {
        ({ headers } = (await new Connections(app).getConnectionCredentials(name)) || {});
      } catch (err) {
        // Only the code. The original message can hold the whole reply, token included.
        throw new AppError(502, 'bad_connection', `Catalyst gave no credentials (${safeToLog(err).code}). Check that the connection exists and is active`);
      }
      const value = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
      // Check it here, because fetch puts an invalid header value in its error message.
      if (typeof value !== 'string' || !/^[\x21-\x7e]+( [\x21-\x7e]+)?$/.test(value)) {
        throw new AppError(502, 'bad_connection', 'The connection gave no usable Authorization header');
      }
      return { Authorization: value };
    }
  };
}

module.exports = { connect };
