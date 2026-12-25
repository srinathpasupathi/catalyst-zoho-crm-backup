'use strict';

const { createHandler } = require('./lib/app');
const { connect } = require('./lib/catalyst');

module.exports = createHandler({ connect: (req) => connect(req, process.env.STRATUS_BUCKET), keyHash: process.env.VIEW_KEY_HASH });
