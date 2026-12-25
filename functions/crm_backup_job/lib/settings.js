'use strict';

const { createHash } = require('node:crypto');
const { centreFor } = require('./data-centres');
const { AppError } = require('./errors');

const MAX_FIELDS = 300; // a choice of this example. COQL takes more
const MAX_CONFIG = 8000; // characters. The list is saved with each backup, in one Text column

function readSettings(env, modules) {
  const wrong = (text) => new AppError(500, 'bad_config', text);
  const number = (name, min, max) => {
    const value = Number(env[name]);
    if (!/^\d+$/.test(env[name] || '') || value < min || value > max) throw wrong(`${name} must be a whole number from ${min} to ${max}`);
    return value;
  };
  if (!env.STRATUS_BUCKET) throw wrong('STRATUS_BUCKET is missing');
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: env.TIME_ZONE || '-' });
  } catch {
    throw wrong('TIME_ZONE must be an IANA time zone such as Europe/London');
  }
  const settings = {
    bucket: env.STRATUS_BUCKET, zone: env.TIME_ZONE, startHour: number('START_HOUR', 0, 23),
    fullEveryDays: number('FULL_EVERY_DAYS', 1, 31), keepDays: number('KEEP_DAYS', 1, 3650), ...crmAccess(env, wrong),
    modules: readModules(modules, wrong)
  };
  settings.modulesHash = createHash('sha256').update(JSON.stringify(settings.modules)).digest('hex').slice(0, 16);
  return settings;
}

// CRM_API_URL is for tests against a stand-in. The token belongs to Zoho only, so it
// is never sent to an address that somebody typed in: with CRM_API_URL there is no token.
function crmAccess(env, wrong) {
  if (env.CRM_API_URL) {
    let url;
    try { url = new URL(env.CRM_API_URL); } catch { throw wrong('CRM_API_URL is not an address'); }
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw wrong('CRM_API_URL must start with https://');
    return { crmApi: url.href.replace(/\/+$/, ''), connection: '' };
  }
  if (!env.CONNECTION_NAME) throw wrong('CONNECTION_NAME is missing');
  return { crmApi: centreFor(env.ZOHO_DC).api, connection: env.CONNECTION_NAME };
}

// These names go into queries and object keys, so check them here.
function readModules(modules, wrong) {
  const names = Object.keys(modules || {});
  if (!names.length || names.length > 30) throw wrong('modules.json needs 1 to 30 modules');
  for (const name of names) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(name)) throw wrong(`modules.json: ${name} is not a module API name`);
    const fields = modules[name];
    if (!Array.isArray(fields) || !fields.length || fields.length > MAX_FIELDS) throw wrong(`modules.json: ${name} needs 1 to ${MAX_FIELDS} fields`);
    if (fields.some((field) => typeof field !== 'string' || !/^[A-Za-z]\w{0,99}(\.[A-Za-z]\w{0,99})?$/.test(field))) throw wrong(`modules.json: ${name} has a field that is not an API name`);
  }
  if (JSON.stringify(modules).length > MAX_CONFIG) throw wrong('modules.json is too long for this example');
  return modules;
}

module.exports = { readSettings };
