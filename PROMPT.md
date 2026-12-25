# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this nightly Zoho CRM backup in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-zoho-crm-backup

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Tell me what CRM's own data backup does and ask if that is enough for me. Go on only if it is not.
3. Check that Node is version 22 or later, then run "npm install" and "npm test". Stop if a test fails.
4. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
6. Ask me which CRM modules and fields I want to look up later, and put their API names into functions/crm_backup_job/modules.json. Suggest leaving out fields with personal data that I do not need.
7. Walk me through README steps 3 to 5 in the console: the connection with read scopes only, the table with Is Unique on step_key and no table permissions for App User, and a bucket that is not public. I approve the connection myself.
8. Ask me for my CRM data centre, time zone, start hour and how many days to keep. Copy both catalyst-config.example.json files to catalyst-config.json and fill them in. Ask me to run "npm run key" myself, to keep the key in my password manager and to give you only the hash.
9. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
10. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy --only functions:crm_backup_job,functions:crm_backup_view".
11. Walk me through the hourly cron in README step 8.
12. After the first finished backup, give me the restore-view command and ask me to compare three records with CRM, one of them a converted lead if I use leads. Also compare the counts in the manifest with CRM.

Keep the unique column, the order of the writes, the read-only CRM calls and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
