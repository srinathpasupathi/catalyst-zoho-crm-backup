'use strict';

const { AppError } = require('./errors');

// A Zoho account lives in one data centre. Tokens come from that centre's accounts server
// and only work with its API domain.
//
// Accounts servers: https://www.zoho.com/crm/developer/docs/api/v8/multi-dc.html
//              and: https://accounts.zoho.com/oauth/serverinfo (sa, ae)
// API domains: https://www.zoho.com/workdrive/developer/docs/api/v1/getting-started-multi-dc-support.html
//
// Not here: places in the serverinfo list, such as the UK, whose API domain I found on no public
// page. Don't guess it: `api_domain` in the reply to a token request tells you.
const CENTRES = {
  us: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  au: { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
  ca: { accounts: 'https://accounts.zohocloud.ca', api: 'https://www.zohoapis.ca' },
  sa: { accounts: 'https://accounts.zoho.sa', api: 'https://www.zohoapis.sa' },
  ae: { accounts: 'https://accounts.zoho.ae', api: 'https://www.zohoapis.ae' },
  cn: { accounts: 'https://accounts.zoho.com.cn', api: 'https://www.zohoapis.com.cn' }
};

// There is no default. With the wrong centre, Zoho answers `invalid_client`, which looks
// like a wrong client ID.
function centreFor(name, centres = CENTRES) {
  if (!Object.hasOwn(centres, String(name))) {
    throw new AppError(500, 'bad_config', `ZOHO_DC must be one of: ${Object.keys(centres).join(', ')}`);
  }
  return centres[name];
}

module.exports = { CENTRES, centreFor };
