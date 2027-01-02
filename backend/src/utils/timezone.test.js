const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidIanaTimeZone, resolveTimeZone } = require('./timezone');
const { updateSettingsSchema } = require('../validators/setting.validator');

test('accepts common IANA store timezones', () => {
  for (const zone of ['Asia/Beirut', 'Asia/Qatar', 'Asia/Dubai', 'Europe/London', 'UTC']) {
    assert.equal(isValidIanaTimeZone(zone), true, zone);
  }
});

test('rejects free-text and empty timezone values', () => {
  assert.equal(isValidIanaTimeZone('Beirut'), false);
  assert.equal(isValidIanaTimeZone('UTC+2'), false);
  assert.equal(isValidIanaTimeZone(''), false);
  assert.equal(isValidIanaTimeZone('   '), false);
  assert.equal(isValidIanaTimeZone(null), false);
});

test('falls back to UTC when the stored zone is missing or invalid', () => {
  assert.equal(resolveTimeZone('Asia/Beirut'), 'Asia/Beirut');
  assert.equal(resolveTimeZone('not-a-zone'), 'UTC');
  assert.equal(resolveTimeZone(undefined), 'UTC');
});

test('settings validator accepts a valid IANA timezone', () => {
  const parsed = updateSettingsSchema.parse({ timezone: 'Asia/Beirut' });
  assert.equal(parsed.timezone, 'Asia/Beirut');
});

test('settings validator rejects an invalid timezone', () => {
  const result = updateSettingsSchema.safeParse({ timezone: 'Beirut' });
  assert.equal(result.success, false);
  assert.match(result.error.errors[0].message, /IANA/i);
});

test('settings validator accepts a null WhatsApp alert list from the settings form', () => {
  const parsed = updateSettingsSchema.parse({
    timezone: 'Asia/Beirut',
    whatsappAlertNumbers: null,
  });
  assert.equal(parsed.timezone, 'Asia/Beirut');
  assert.equal(parsed.whatsappAlertNumbers, null);
});
