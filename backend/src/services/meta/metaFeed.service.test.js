const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { getPublicFeedUrl } = require('./metaFeed.service');

describe('getPublicFeedUrl', () => {
  it('never embeds access_token or META token material', () => {
    const req = {
      get: (name) => {
        const n = String(name).toLowerCase();
        if (n === 'x-forwarded-proto') return 'https';
        if (n === 'host' || n === 'x-forwarded-host') return 'api.scosha.shop';
        return undefined;
      },
      protocol: 'https',
    };
    const url = getPublicFeedUrl(req);
    assert.match(url, /\/api\/v1\/meta\/product-feed$/);
    assert.equal(url.includes('access_token'), false);
    assert.equal(url.includes('token='), false);
  });
});
