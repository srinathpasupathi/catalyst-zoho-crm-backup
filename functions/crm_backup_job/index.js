'use strict';

const { connect } = require('./lib/catalyst');
const { createCrm } = require('./lib/crm');
const { safeToLog } = require('./lib/errors');
const { runBackup } = require('./lib/run');
const { readSettings } = require('./lib/settings');

module.exports = async (jobRequest, context) => {
  let ok = false;
  try {
    const settings = readSettings(process.env, require('./modules.json'));
    const store = await connect(context, settings);
    const crm = createCrm({ api: settings.crmApi, getHeaders: () => (settings.connection ? store.crmHeaders(settings.connection) : {}) });
    const outcome = await runBackup({
      settings, store, crm,
      remainingMs: () => {
        const ms = Number(context.getRemainingExecutionTimeMs());
        if (!Number.isFinite(ms)) throw new Error('Could not read the remaining execution time');
        return ms;
      },
      log: (line) => console.log(line)
    });
    console.log(`crm_backup_job: ${outcome}`);
    ok = true;
  } catch (err) {
    // Chosen fields only. A whole SDK error can hold a token.
    console.error('crm_backup_job failed', JSON.stringify(safeToLog(err)));
  }
  if (ok) context.closeWithSuccess(); else context.closeWithFailure();
};
