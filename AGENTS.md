# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Nightly backup of Zoho CRM modules on Catalyst by Zoho. One job function, one read-only Advanced I/O function, one Data Store table, one Stratus bucket.

## Layout

- `functions/crm_backup_job/modules.json`: modules and fields to save
- `functions/crm_backup_job/lib/run.js`: one job. The order of the writes matters
- `functions/crm_backup_job/lib/plan.js`: day, full or changes, next page, manifest, what to delete. No I/O
- `functions/crm_backup_job/lib/crm.js`: the only file that calls Zoho CRM. Read only
- `functions/crm_backup_job/lib/settings.js`: checks environment variables and `modules.json`
- `functions/crm_backup_view/lib/view.js`: finds a record as it was on a date
- `functions/crm_backup_view/lib/app.js`: routes, key, error answers
- `functions/*/lib/catalyst.js`: the only files with Catalyst SDK calls
- `functions/*/lib/errors.js`: what may be logged. Both copies must be the same
- `dev/`: key maker and the `restore-view` command. Never deployed

## Commands

- `npm install`, then `npm test`: 28 tests, no network, no account
- `npm run key`: a new view key and its hash
- `VIEW_URL=... VIEW_KEY=... npm run restore-view -- MODULE RECORD_ID YYYY-MM-DD`
- `catalyst deploy --only functions:crm_backup_job,functions:crm_backup_view`: ask the user first

## Facts this code relies on

- Use the exact versions in `package.json`, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`. Always pass the app to the service class, so calls run with the scope you chose.
- SDK calls reject with a plain object `{ statusCode, code, message }`, not an `Error`. Log chosen fields only. An error from Connections can hold a token.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. Compare `step_token`.
- A conditional UPDATE is not a lock. Use an insert into a unique column.
- `LIMIT offset,count` counts from 1. By default a SELECT or DELETE takes up to 300 rows. A Text column holds 10,000 characters by default, so check the length before saving.
- Deleting an object from Stratus takes a while. It can still be listed for a minute or so, so never loop until a listing is empty.
- Give the pool more memory than the function.
- CRM's Query API returns up to 2,000 records per query by default. IDs are larger than a JavaScript number can hold: use `BigInt` or text.
- CRM answers 204 without a body when there is nothing to return.

## Do not change

- `CrmBackupSteps.step_key` must stay unique, and must stay day and number.
- The order: file, then row, then manifest, then the `done` row. When deleting: manifest, files, rows, and the `start` row last.
- `sinceMs` comes from the start of the last finished backup, not from its end.
- Read pages by ID, not by page number.
- `daysToDelete` must keep the newest full backup that is old enough, and everything after it.
- `crm.js` must not get a function that writes to CRM.
- With `CRM_API_URL` set, no token may be fetched or sent.
- Do not log records, tokens, or whole errors.
- The live test used a stand-in for CRM, and deleting old backups was not tested live. Do not claim more in README.md unless it was done.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
