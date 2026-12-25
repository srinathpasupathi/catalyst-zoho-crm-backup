'use strict';
// npm run key: makes a view key and the hash of it for catalyst-config.json.
const crypto = require('node:crypto');

const key = crypto.randomBytes(32).toString('base64url');
console.log(`View key, keep it in a password manager: ${key}`);
console.log(`VIEW_KEY_HASH:                           ${crypto.createHash('sha256').update(key).digest('hex')}`);
