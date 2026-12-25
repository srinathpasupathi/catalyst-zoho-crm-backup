'use strict';
// VIEW_URL=... VIEW_KEY=... npm run restore-view -- Leads 100000000000001 2027-03-01
// Shows a record as it was in the backup of that day. It asks our own function and
// never talks to Zoho CRM, so it cannot change anything there.

async function main() {
  const [module, id, date] = process.argv.slice(2);
  const { VIEW_URL, VIEW_KEY } = process.env;
  if (!VIEW_URL || !VIEW_KEY || !date) throw new Error('Usage: VIEW_URL=https://YOUR_APP_DOMAIN/server/crm_backup_view VIEW_KEY=... npm run restore-view -- MODULE RECORD_ID YYYY-MM-DD');
  const response = await fetch(`${VIEW_URL.replace(/\/+$/, '')}/record`, {
    method: 'POST', headers: { 'x-view-key': VIEW_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ module, id, date })
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status} ${answer.message || 'The function gave no readable answer'}`);
  console.log(`${module} ${id}, from the backup of ${answer.backup} (started ${answer.backup_started_at})`);
  if (answer.status === 'not_there') console.log('This record was not in Zoho CRM then.');
  if (answer.status === 'deleted') console.log(`This record was deleted${answer.deleted_time ? ` at ${answer.deleted_time}` : ''}.`);
  if (answer.status === 'found') {
    for (const [field, value] of Object.entries(answer.record)) console.log(`  ${field}: ${value !== null && typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
