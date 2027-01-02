const test = require('node:test');
const assert = require('node:assert/strict');
const { formatOrderDateParts } = require('./orderMoney');

test('formats order date and time in the store timezone', () => {
  const parts = formatOrderDateParts('2027-01-02T10:15:00.000Z', 'Asia/Beirut');
  assert.equal(parts.date, '02/01/27');
  assert.equal(parts.time, '12:15');
});

test('formats the same instant differently in UTC', () => {
  const parts = formatOrderDateParts('2027-01-02T10:15:00.000Z', 'UTC');
  assert.equal(parts.date, '02/01/27');
  assert.equal(parts.time, '10:15');
});

test('falls back to UTC when the timezone is invalid', () => {
  const parts = formatOrderDateParts('2027-01-02T10:15:00.000Z', 'Beirut');
  assert.equal(parts.time, '10:15');
});
