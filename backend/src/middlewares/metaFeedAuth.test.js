const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { safeEqual, extractFeedToken } = require('./metaFeedAuth');

describe('metaFeedAuth', () => {
  it('safeEqual is timing-safe and length-aware', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
  });

  it('extractFeedToken prefers headers over query', () => {
    const req = {
      get: (name) => {
        const n = String(name).toLowerCase();
        if (n === 'x-catalog-feed-token') return ' header-token ';
        return '';
      },
      query: { access_token: 'query-token' },
    };
    assert.equal(extractFeedToken(req), 'header-token');
  });

  it('extractFeedToken accepts Bearer and query fallbacks', () => {
    const bearer = {
      get: (name) => (String(name).toLowerCase() === 'authorization' ? 'Bearer secret-xyz' : ''),
      query: {},
    };
    assert.equal(extractFeedToken(bearer), 'secret-xyz');

    const queryOnly = {
      get: () => '',
      query: { token: 'q-token' },
    };
    assert.equal(extractFeedToken(queryOnly), 'q-token');
  });
});
