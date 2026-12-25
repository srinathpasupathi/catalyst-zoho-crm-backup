'use strict';

// The only file of this function that uses the Catalyst SDK. It only reads.

const { zcAuth } = require('@zcatalyst/auth');
const { Stratus } = require('@zcatalyst/stratus');

const MANIFESTS = 'crm/manifests/';

async function connect(req, bucketName) {
  // Admin scope: the caller has a key and no Catalyst account. app.js has checked the key.
  const app = await zcAuth.init(req, { scope: 'admin' });
  const bucket = new Stratus(app).bucket(bucketName);
  return {
    // The days that have a manifest, oldest first.
    async days() {
      const days = [];
      for (let token; ;) {
        const page = await bucket.listPagedObjects({ prefix: MANIFESTS, maxKeys: '1000', ...(token && { continuationToken: token }) });
        for (const object of page.contents) {
          const day = /^crm\/manifests\/(\d{4}-\d\d-\d\d)\.json$/.exec(object.toJSON().key)?.[1];
          if (day) days.push(day);
        }
        if (!page.next_continuation_token) return days.sort();
        token = page.next_continuation_token;
      }
    },
    manifest: async (day) => JSON.parse(await read(`${MANIFESTS}${day}.json`)),
    read
  };

  async function read(key) {
    const chunks = [];
    for await (const chunk of await bucket.getObject(key)) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
}

module.exports = { connect };
