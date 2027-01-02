process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'mysql://u:p@127.0.0.1:3306/scosha_test';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET || 'test-access-secret-16';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-16';
process.env.STOREFRONT_URL = 'https://scosha.shop';

const test = require('node:test');
const assert = require('node:assert/strict');
const { otpEmail, verifyEmailPageUrl } = require('./otpEmail');

const OTP = '654321';
const EMAIL = 'customer@example.com';

test('verify URL uses storefront config and prefills email without the code', () => {
  const url = verifyEmailPageUrl(EMAIL);
  assert.equal(url, 'https://scosha.shop/verify-email?email=customer%40example.com');
  assert.equal(url.includes(OTP), false);
  assert.doesNotMatch(url, /otp=/i);
});

test('OTP email shows the code and a Verify my email button whose link has no code', () => {
  const html = otpEmail({ name: 'Ada', otp: OTP, email: EMAIL });
  assert.match(html, /SCOSHA/);
  assert.match(html, new RegExp(OTP));
  assert.match(html, />Verify my email</);
  assert.match(html, /If the button does not work, open this link/);

  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(hrefs.length >= 2, 'button and fallback link should both be present');
  for (const href of hrefs) {
    assert.match(href, /^https:\/\/scosha\.shop\/verify-email\?email=customer%40example\.com$/);
    assert.equal(href.includes(OTP), false);
    assert.doesNotMatch(href, /[?&]otp=/i);
  }
});
