# Nightly Zoho CRM backup, on Catalyst by Zoho

Copies the Zoho CRM modules that you choose to files every night, so your team can look up what a record said last week. It runs on [Catalyst by Zoho](https://catalyst.zoho.com/) as one scheduled job and one small function.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

**Not tested against a real Zoho CRM.** The job ran on a live Catalyst project, but CRM was a stand-in: a small function that answers like the CRM API, with made-up records. The queries, the list of deleted records and the token from Connections have never met a real CRM. See [Status](#status), and compare a few records yourself before you rely on it.

## Try CRM's own backup first

Zoho CRM has a [data backup](https://help.zoho.com/portal/en/kb/crm/data-administration/data-backup) under **Setup > Data Administration > Data Backup**. An administrator can ask for a copy or schedule one, and download it. If you want a full copy in a safe place now and then, use that. It needs no code.

This example is for a different question: "What was the stage of this deal on 3 March, and who owned it?" It keeps a state for every day, saves only what changed, and finds one record without opening a big export.

It isn't a replacement for CRM's backup. It saves the fields that you list, not attachments, notes, layouts or settings, and it can't put anything back into CRM.

## What it does

- Reads every record of your modules on the first night. After that, it reads only changed and deleted records, with a full copy every 7 days.
- Goes on in the next job if time runs out, at the page where it stopped.
- Makes one backup per day, even if two jobs run at once.
- Writes a manifest with counts and checksums last. A day without a manifest is not a backup, and nothing reads it.
- Deletes backups that are older than you want, but never one that a newer backup still needs. **This part was tested locally only,** so watch the first deletion in your own project.
- Shows a record as it was on a date with `npm run restore-view`. It only shows it. Nothing here can write to CRM.

## How it fits together

```text
cron, every hour
   v
functions/crm_backup_job ---> Connections: a token with read scopes
   |                     ---> Zoho CRM: Query API and deleted records
   +--> Stratus: crm/parts/DAY/...jsonl.gz, then crm/manifests/DAY.json
   +--> Data Store: CrmBackupSteps, one row per page

npm run restore-view ---> functions/crm_backup_view ---> Stratus, read only
```

| File | What's in it |
| --- | --- |
| `crm_backup_job/modules.json` | the modules and fields to save |
| `crm_backup_job/lib/run.js` | one job, from the first page to the manifest |
| `crm_backup_job/lib/plan.js` | which day, full or changes, what's next, what to delete |
| `crm_backup_job/lib/crm.js` | the two read-only CRM calls |
| `crm_backup_job/lib/settings.js`, `data-centres.js` | checks the settings, knows the API address of each data centre |
| `crm_backup_view/lib/view.js` | finds a record as it was on a date |
| `lib/catalyst.js` in both | the only files that use the Catalyst SDK |

## Set it up

The quickest way is to open the repo in Claude Code, Codex or Cursor and paste the prompt from [PROMPT.md](PROMPT.md).

To do it yourself, you need Node.js 22 or later (I use 24), a Catalyst project, and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. Get the code, run the tests and link the folder to your project. It keeps the existing `catalyst.json`. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   npm install
   npm test
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   ```

2. Put your modules and fields into `functions/crm_backup_job/modules.json`. Use the API names from **Setup > Developer Hub > APIs and SDKs > API Names** in CRM. A name that doesn't exist makes the query fail. `id` and `Modified_Time` are always saved.

3. In the Catalyst console, open **CloudScale > Connections** and create a connection with the default service **Zoho CRM** ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/connections/establish-default-connection/)). Choose only read scopes. You can't change them later.

   - `ZohoCRM.coql.READ`
   - `ZohoCRM.modules.leads.READ`, `ZohoCRM.modules.contacts.READ`, `ZohoCRM.modules.deals.READ`, and one more for each other module

   The CRM user who approves the connection must be able to see all records. The backup has only what this user can see.

4. Open **CloudScale > Data Store** and create a table called `CrmBackupSteps`.

   | Column | Type | Mandatory | Is Unique |
   | --- | --- | --- | --- |
   | `step_key` | Var Char | yes | **yes** |
   | `run_day` | Var Char | yes | no |
   | `step_kind` | Var Char | yes | no |
   | `step_token` | Var Char | yes | no |
   | `step_json` | Text | yes | no |

   Clear all permissions of the **App User** role for this table ([docs](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/)). The job uses admin scope. It stops if `step_key` isn't unique.

5. Open **CloudScale > Stratus** and create a bucket for the backups. Don't make it public. It will hold customer data.

   Keep nothing else in this bucket. The job writes to `crm/manifests/` and `crm/parts/`, and deletes old backups there. If you must share a bucket, change these paths in `crm_backup_job/lib/run.js` and `crm_backup_view/lib/catalyst.js` first.

6. Copy both config files. Git ignores the copies.

   ```bash
   cp functions/crm_backup_job/catalyst-config.example.json functions/crm_backup_job/catalyst-config.json
   cp functions/crm_backup_view/catalyst-config.example.json functions/crm_backup_view/catalyst-config.json
   npm run key
   ```

   | Variable | Value |
   | --- | --- |
   | `STRATUS_BUCKET` | the name of the bucket, in both files |
   | `ZOHO_DC` | where the CRM account lives: `us`, `eu`, `in`, `au`, `jp`, `ca`, `sa`, `ae` or `cn` |
   | `CONNECTION_NAME` | the Connection Link Name |
   | `TIME_ZONE`, `START_HOUR` | when the backup of a day starts, such as `Europe/London` and `1` |
   | `FULL_EVERY_DAYS` | days between two full copies |
   | `KEEP_DAYS` | how far back you want to look |
   | `VIEW_KEY_HASH` | the hash from `npm run key`. Keep the key itself in a password manager |

7. Deploy. The deploy prints the address of the view function.

   ```bash
   catalyst deploy --only functions:crm_backup_job,functions:crm_backup_view
   ```

8. In **Job Scheduling**, create a cron that starts `crm_backup_job` **every hour** ([docs](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/submit-job-predefined-cron/)). It needs a job pool for functions, with more memory than the 512 MB of this function. 1024 MB leaves room for the next job if one hangs.

   Every hour, not every night: the first job after `START_HOUR` begins the backup, the next ones go on with it or try again after an error, and once the day is done the rest stop at once.

9. Look at the job's log. When it says the backup is finished, look up a record that you know.

   ```bash
   export VIEW_URL=https://YOUR_PROJECT_DOMAIN/server/crm_backup_view
   read -rs VIEW_KEY && export VIEW_KEY
   npm run restore-view -- Deals RECORD_ID 2027-03-03
   ```

## Look up a record

```text
Deals 100000000000001, from the backup of 2027-03-03 (started 2027-03-03T01:00:12.000Z)
  id: 100000000000001
  Modified_Time: 2027-03-01T14:20:00+00:00
  Deal_Name: Example deal
  Stage: Negotiation/Review
```

The date means the backup that started on that day, so with `START_HOUR` 1 you see the record as it was in that night. If there is no backup of that day, you get the one before, and the answer says which.

The view function has two routes. Both need the `x-view-key` header.

| Route | Answer |
| --- | --- |
| `GET /backups` | the newest 60 days that have a finished backup |
| `POST /record` with `{"module":"Deals","id":"...","date":"2027-03-03"}` | `status` is `found` with the `record`, `deleted`, or `not_there` if the record wasn't in CRM then |

## How it stays right

- **No record is skipped while pages are read.** Each query asks for the records after the last ID, in the order of the IDs. With page numbers, one deleted record would move all later ones forward, and one would be missed. With CRM's page tokens, a backup could not go on after they [expire](https://www.zoho.com/crm/developer/docs/api/v8/get-records.html). The job also checks that the IDs really go up, and stops if they don't.
- **Changes during a backup are caught.** The next backup asks for everything that changed since this one *started*, minus 10 minutes for clocks that differ.
- **One backup per day.** Each page gets the next number of the day in a unique column. If two jobs work on the same day, only one can add number 7. The other one stops, and its file is in no manifest.
- **A half backup can't look whole.** File first, then the row, and the manifest after the last page. A job that breaks off at any point leaves no manifest, and the next job goes on from the rows.
- **Damage is noticed.** The manifest has a checksum for each file. If a file doesn't match, you get an error and not an old or wrong record.
- **A missing night is no gap.** The next backup starts where the last finished one did.
- **Old backups go only when nothing needs them.** A backup with changes needs the full copy before it. So the newest full copy that is at least `KEEP_DAYS` old stays, with everything after it. You keep up to `FULL_EVERY_DAYS` more days than you asked for.

## Things that can catch you out

- **These files are customer data.** Whoever has the view key can read every saved record. Give it to few people, and save only the fields that you need.
- **Deleting in CRM doesn't delete here.** If a person asks you to erase their data, it stays in the backups until `KEEP_DAYS` is over. Choose this number with that in mind, or delete the days yourself.
- **Not every change has a new modified time.** A formula field can change without one, and a record that comes back from the recycle bin may keep its old one. That is why there is a full copy every few days. Until then, such a record shows its older state.
- **The full copy costs API credits.** A query for 2,000 records costs [3 API credits](https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html), so 100,000 records cost about 150. The hourly jobs after that cost none.
- **Some fields can't be read this way.** The [Query API](https://www.zoho.com/crm/developer/docs/api/v8/COQL-Limitations.html) doesn't return multi-select lookups, file and image uploads or line items in some modules. Subforms aren't covered here either.
- **Converted leads may be missing.** The docs of the Query API don't say whether a query returns them.
- **More than 2,000 deletions since the last backup** make the job read that module completely instead. The page order of the list of deleted records isn't documented, so it's read in one go and not over several jobs.
- **A lookup field saves what CRM sends for it,** usually an ID. To see the name of the account on that day, look up the account too.
- **Changing `modules.json` starts a full copy** on the next day. A backup that has already begun keeps the old list.
- **A token never goes to another address.** `CRM_API_URL` sends the queries to a stand-in for tests. When it is set, the job asks for no token at all. Leave it out for real use.
- **Many fields need more memory.** A page of 2,000 records is held in memory. With 200 text fields the code used about 410 MB of 512 MB, and with 150 fields a job with 256 MB died. If a job starts and its log just ends, raise `memory` in `catalyst-config.json`, or save fewer fields.
- **If a job dies, the backup is safe.** The next job goes on from the last saved page. Give the job pool more memory than the function, so that one stuck job doesn't hold up the next.
- **A deploy replaces all environment variables** with the ones in `catalyst-config.json`. Keep the files complete.
- **Always pass the app to the service class**, so calls run with the scope you chose.

## When not to use this

- You need a copy of everything, with attachments. Use CRM's own data backup.
- You want to undo a mistake in many records. This shows old values, but doesn't write them back.
- You want to know who changed a field. Look at the record's timeline or the audit log in CRM.
- You have millions of records. CRM's [Bulk Read API](https://www.zoho.com/crm/developer/docs/api/v8/bulk-read/overview.html) is made for that.

## Status

- **Tested locally** with 28 automated tests on Node.js 24. They run the real `@zcatalyst` packages against a small fake Catalyst API and a fake Zoho CRM in `test/`, both written from the public docs. One test breaks the job off at every single write and checks that the next job repairs it.
- **Run live** on 25 December 2026 in the Development environment, with a stand-in for CRM and made-up records: full backups and backups with changes, one backup over four jobs, six runs at once, a job that died in the middle, bad answers from CRM, pages of 2,000 records, an every-minute cron, and looking up records. The files gave back the same records each time. [RESULTS.md](RESULTS.md) has the details.
- **Tested locally only:** deleting old backups, the 90 second limit for an answer from CRM, more than 2,000 deletions, and getting a new token after a 401. Deleting was switched off in the live test. Watch the first deletion in your own project: the log says `deleted the backup of` and the day.
- **Not tested:** anything with a real Zoho CRM, which includes the queries, the list of deleted records and a working connection. The console steps for the table, the bucket and the connection were not followed by hand.

All people and records are made up.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-zoho-crm-web-leads](https://github.com/srinathpasupathi/catalyst-zoho-crm-web-leads): send website forms to Zoho CRM as leads, without losing or doubling any
- [catalyst-zoho-books-payment-reminders](https://github.com/srinathpasupathi/catalyst-zoho-books-payment-reminders): remind customers of open Zoho Books invoices, once for each step
- [catalyst-zoho-desk-cliq-alerts](https://github.com/srinathpasupathi/catalyst-zoho-desk-cliq-alerts): alert a Zoho Cliq channel when a Zoho Desk ticket waits too long
- [catalyst-stripe-to-zoho-books](https://github.com/srinathpasupathi/catalyst-stripe-to-zoho-books): record Stripe payments and refunds once in Zoho Books

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
