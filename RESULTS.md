# Test results

What happened when this version ran on a live Catalyst project. **Zoho CRM was a stand-in**: a small function that answers like the CRM API, with made-up records. No CRM account and no connection was used.

## Setup

| | |
|---|---|
| Date | 25 December 2026 |
| Environment | Development, India data centre |
| Functions | the job with 256 MB, and the view, on the `node24` stack |
| Job pool | 512 MB |
| CLI | `zcatalyst-cli` 1.27.2 |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0, `@zcatalyst/stratus` 1.1.1 |

For the test, the copy that was deployed had these changes:

- its own path in a bucket that other tests used too
- deleting switched off
- job parameters for the date, the modules, the page size of the stand-in and the time that is left
- memory and time written to the log
- file lists read two at a time in the view, to test the continuation

After the test, a comment in the job was reworded and two local tests were added. The code that runs is the same.

The table was made through the Catalyst API with the columns from the README. After clearing the `App User` role, reading the permissions again showed an empty list. The project was shared, so the number of 429 answers says little about your own project.

## Local tests

```bash
npm install
npm test
```

28 passed, 0 failed, on Node.js 24. Eleven rules were broken on purpose, one at a time. Two of them went unnoticed at first (the 10 minutes of overlap, and deleting the manifest before the files), so each got a test. After that, at least one test failed for each of the eleven.

## Backups and restored records

Three modules with 700 records each. Each day, some records were changed, deleted and added. A script read the manifest and the files, checked each checksum, rebuilt the records and compared them with what the stand-in had on that day.

| Day | Kind | Records per module | Wrong or missing |
|---|---|---|---|
| 1 | full | 700 | 0 |
| 2 | changes | 695 | 0 |
| 3 | changes, after failed jobs | 690 | 0 |
| 4 | full, after 3 days | 685 | 0 |
| 5 | changes | 680 | 0 |
| 6 | changes | 675 | 0 |

Every file came back from Stratus still zipped and with the right checksum. Text with quotes, accents and emoji was unchanged. A list of 22 files was the same when read in pages of 1, 3 and 1,000.

## One backup over several jobs

`getRemainingExecutionTimeMs()` was the number 899,500 at the start of a job, and went down with the time.

To avoid waiting 13 minutes per job, 720 seconds were taken off that value. A backup of 42 pages then took four jobs. The first three stopped after 12 pages each, with no manifest, and the fourth finished it. All 500 records were there, and no page was read twice.

## Several at once

| Test | Rounds | Result |
|---|---|---|
| Six runs begin the same day | 8 | one `start` row each time, one finished backup |
| Six runs want the next page of the same day | 8 | one row per number each time, one finished backup |
| Two jobs in the pool | 6 | one row per number each time |

The first two tests called the code of the job from HTTP requests, because the job pool had no room for six jobs. The runs overlapped in 15 of the 16 rounds. In four of these rounds, some calls to the stand-in got a 429 from Catalyst. In the very first round, right after the deploy, three of the six calls got a 404, so only three runs took part. In the test with two jobs, two rounds stopped at a 429 and one more job finished each of them. All records were right afterwards. The files of runs that came second were left over, and no manifest named them.

## Bad answers and a job that dies

| The stand-in | Result |
|---|---|
| 401, 429, 500, or 200 with text that isn't JSON | the job fails, the pages so far stay, no manifest |
| no answer for 120 seconds | the job failed after 31 seconds, when Catalyst ended the call |
| an address where nothing listens | the job failed at once |

A process was ended right after it saved a file and before it added the row. There was no manifest, and the next job finished the day with the right records.

## Big pages

2,500 records, so one page of 2,000 and one of 500, with text fields of about 45 characters.

| Fields | Memory of the function | Most memory used | Result |
|---|---|---|---|
| 50 | 256 MB, as a job | 178 MB | right |
| 150 | 256 MB, as a job | not known | the log ended after the start, no manifest |
| 100 | 512 MB, over HTTP | 252 MB | right |
| 150 | 512 MB, over HTTP | 333 MB | right |
| 200 | 512 MB, over HTTP | 411 MB | right |

"Right" means that the stored files were read again and all 2,500 records were compared.

## Cron

A cron that ran every minute made a backup on its first run. On the second one, the log said that the backup was finished already. The cron was deleted afterwards.

## Looking up records

| Request | Answer |
|---|---|
| Right key | 200 |
| Wrong key, no key | 401, for both routes |
| ID as a number, a module name with a quote | 400 |
| A module that isn't in the backup, a date before the first backup | 404 |

13 lookups gave the right state: before and after a change, before and after a deletion, not there yet, and new. `npm run restore-view` showed a record from the live project.

## Headers and logs

`If-Modified-Since` with an offset of `+00:00` arrived unchanged. The stand-in refuses requests with an `Authorization` header, and none came.

211 lines of the job's log had dates, module names, counts and error codes, and no field values, keys or tokens.

## Not tested live

- Zoho CRM itself: the queries, the list of deleted records, Connections and its token.
- Deleting old backups, and the empty folder. Both are tested locally only.
- The 90 second limit for an answer from CRM. The stand-in was cut off before that.
- More than 2,000 deletions.
- A job that runs for its full time.
- The steps in the console.
