const test = require('node:test');
const assert = require('node:assert/strict');
const { ApiError } = require('../utils/ApiError');
const { fileFilter, sanitizePublicId } = require('./upload');

test('public ids drop characters outside the safe set', () => {
  const id = sanitizePublicId('coat&winter?.png');
  assert.match(id, /^\d+-coat-winter-[a-z0-9]+$/);
  assert.equal(id.includes('&'), false);
  assert.equal(id.includes('?'), false);
});

test('public ids stay short even with long original names', () => {
  const id = sanitizePublicId(`${'WhatsApp-Image-'.repeat(20)}.jpg`);
  assert.ok(id.length <= 80, `expected short public id, got length ${id.length}`);
});

test('file filter rejects unsupported MIME types', () => {
  fileFilter({}, { mimetype: 'text/html' }, (error, accepted) => {
    assert.equal(accepted, false);
    assert.ok(error instanceof ApiError);
    assert.match(error.message, /Unsupported file type/);
  });
});

test('file filter accepts the image allowlist', () => {
  for (const mimetype of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
    fileFilter({}, { mimetype }, (error, accepted) => {
      assert.equal(error, null);
      assert.equal(accepted, true);
    });
  }
});
