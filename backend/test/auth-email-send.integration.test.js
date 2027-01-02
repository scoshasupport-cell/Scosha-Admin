const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');

const EMAIL_SEND_FAILED_MESSAGE =
  "We couldn't send the code. Please try again in a minute or contact us.";

test.before(async () => {
  await h.startApp();
});

test.after(async () => {
  await h.cleanup();
  await h.stopApp();
  await h.prisma.$disconnect();
});

function uniqueEmail(label) {
  return `${h.RUN_ID}-${label}-${crypto.randomBytes(3).toString('hex')}@example.test`;
}

function assertCustomerSafeFailure(payload, text) {
  assert.equal(payload.emailSent, false, text);
  assert.equal(payload.message, EMAIL_SEND_FAILED_MESSAGE, text);
  assert.doesNotMatch(String(payload.message || ''), /server log/i, text);
  assert.doesNotMatch(text, /server log/i);
}

test('register reports emailSent false with a customer-safe message when mail is not delivered', async () => {
  const email = uniqueEmail('register-mail');
  const res = await h.api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Mail Fail',
      email,
      password: 'Passw0rd!test',
    },
  });

  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.data.requiresEmailVerification, true);
  assertCustomerSafeFailure(res.json.data, res.text);
  assert.equal(res.json.message, EMAIL_SEND_FAILED_MESSAGE, res.text);
  assert.equal(res.json.data.user, undefined, res.text);
  assert.equal(h.cookieValue(res, 'accessToken'), null, res.text);

  const user = await h.prisma.user.findUnique({ where: { email } });
  assert.ok(user);
  assert.equal(user.isEmailVerified, false);
  await h.prisma.user.delete({ where: { id: user.id } }).catch(() => {});
});

test('resend-otp reports emailSent false with a customer-safe message when mail is not delivered', async () => {
  const email = uniqueEmail('resend-mail');
  const { user } = await h.createCustomer({ email, verified: false });
  await h.prisma.user.update({
    where: { id: user.id },
    data: {
      isEmailVerified: false,
      otpExpiry: new Date(Date.now() - 1000),
    },
  });

  const res = await h.api('/auth/resend-otp', {
    method: 'POST',
    body: { email },
  });

  assert.equal(res.status, 200, res.text);
  assertCustomerSafeFailure(res.json.data, res.text);
  assert.equal(res.json.message, EMAIL_SEND_FAILED_MESSAGE, res.text);
});

test('already-verified email still returns 409 EMAIL_ALREADY_VERIFIED', async () => {
  const email = uniqueEmail('verified-keep');
  const { user } = await h.createCustomer({ email, verified: true });

  const res = await h.api('/auth/verify-email', {
    method: 'POST',
    body: { email: user.email, otp: '000000' },
  });

  assert.equal(res.status, 409, res.text);
  assert.equal(res.json.code, 'EMAIL_ALREADY_VERIFIED');
});
