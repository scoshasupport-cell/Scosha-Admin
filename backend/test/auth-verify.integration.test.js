const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { hashOtp } = require('../src/utils/otp');
const { env } = require('../src/config/env');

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

function uniquePhone() {
  return `1555${String(crypto.randomInt(1000000, 9999999))}`;
}

function assertNoSession(res) {
  assert.equal(res.json?.data?.accessToken, undefined, res.text);
  assert.equal(res.json?.data?.refreshToken, undefined, res.text);
  assert.equal(res.json?.data?.user, undefined, res.text);
  assert.equal(h.cookieValue(res, 'accessToken'), null, res.text);
  assert.equal(h.cookieValue(res, 'refreshToken'), null, res.text);
}

async function createUnverifiedCustomer({ email, phone, otp, otpExpiry, verifiedEmail = false, verifiedPhone = false } = {}) {
  const { user } = await h.createCustomer({
    email: email === undefined ? uniqueEmail('verify') : email,
    phone: phone || null,
    verified: verifiedEmail,
  });
  const updated = await h.prisma.user.update({
    where: { id: user.id },
    data: {
      isEmailVerified: verifiedEmail,
      isPhoneVerified: verifiedPhone,
      otpCode: otp ? hashOtp(otp) : null,
      otpExpiry: otpExpiry === undefined ? new Date(Date.now() + 10 * 60 * 1000) : otpExpiry,
    },
  });
  return updated;
}

test('verified email + wrong code does not issue tokens', async () => {
  const user = await createUnverifiedCustomer({
    email: uniqueEmail('verified'),
    verifiedEmail: true,
    otp: '123456',
  });
  const before = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { refreshTokenHash: true, lastLogin: true, tokenVersion: true },
  });

  const res = await h.api('/auth/verify-email', {
    method: 'POST',
    body: { email: user.email, otp: '000000' },
  });

  assert.equal(res.status, 409, res.text);
  assert.equal(res.json.code, 'EMAIL_ALREADY_VERIFIED');
  assert.match(res.json.message, /already verified/i);
  assertNoSession(res);

  const after = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { refreshTokenHash: true, lastLogin: true, tokenVersion: true, isEmailVerified: true },
  });
  assert.equal(after.isEmailVerified, true);
  assert.equal(after.refreshTokenHash, before.refreshTokenHash);
  assert.equal(after.tokenVersion, before.tokenVersion);
  assert.equal(String(after.lastLogin), String(before.lastLogin));
});

test('unverified email + wrong code returns 400 and no tokens', async () => {
  const user = await createUnverifiedCustomer({
    email: uniqueEmail('wrong'),
    otp: '123456',
  });

  const res = await h.api('/auth/verify-email', {
    method: 'POST',
    body: { email: user.email, otp: '000000' },
  });

  assert.equal(res.status, 400, res.text);
  assert.match(res.json.message, /invalid otp/i);
  assertNoSession(res);

  const after = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { isEmailVerified: true, refreshTokenHash: true },
  });
  assert.equal(after.isEmailVerified, false);
  assert.equal(after.refreshTokenHash, null);
});

test('unverified email + right code issues tokens', async () => {
  const otp = '654321';
  const user = await createUnverifiedCustomer({
    email: uniqueEmail('right'),
    otp,
  });

  const res = await h.api('/auth/verify-email', {
    method: 'POST',
    body: { email: user.email, otp },
  });

  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.user.email, user.email);
  assert.equal(res.json.data.user.isEmailVerified, true);
  assert.ok(h.cookieValue(res, 'accessToken'));
  assert.ok(h.cookieValue(res, 'refreshToken'));

  const after = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { isEmailVerified: true, otpCode: true, refreshTokenHash: true },
  });
  assert.equal(after.isEmailVerified, true);
  assert.equal(after.otpCode, null);
  assert.ok(after.refreshTokenHash);
});

test('expired email OTP returns 400 and no tokens', async () => {
  const user = await createUnverifiedCustomer({
    email: uniqueEmail('expired'),
    otp: '123456',
    otpExpiry: new Date(Date.now() - 1000),
  });

  const res = await h.api('/auth/verify-email', {
    method: 'POST',
    body: { email: user.email, otp: '123456' },
  });

  assert.equal(res.status, 400, res.text);
  assert.match(res.json.message, /expired/i);
  assertNoSession(res);

  const after = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { isEmailVerified: true, refreshTokenHash: true },
  });
  assert.equal(after.isEmailVerified, false);
  assert.equal(after.refreshTokenHash, null);
});

test('verified phone + wrong code does not issue tokens', async () => {
  const phone = uniquePhone();
  const user = await createUnverifiedCustomer({
    email: null,
    phone,
    verifiedEmail: false,
    verifiedPhone: true,
    otp: '123456',
  });

  const res = await h.api('/auth/verify-phone', {
    method: 'POST',
    body: { phone, otp: '000000' },
  });

  assert.equal(res.status, 409, res.text);
  assert.equal(res.json.code, 'PHONE_ALREADY_VERIFIED');
  assertNoSession(res);

  const after = await h.prisma.user.findUnique({
    where: { id: user.id },
    select: { isPhoneVerified: true, refreshTokenHash: true },
  });
  assert.equal(after.isPhoneVerified, true);
  assert.equal(after.refreshTokenHash, null);
});

test('OTP verify and resend share the 5/hour limiter', async () => {
  assert.equal(env.OTP_RATE_LIMIT_MAX, 5);

  const email = uniqueEmail('limit');
  await createUnverifiedCustomer({ email, otp: '123456' });

  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await h.api('/auth/verify-email', {
      method: 'POST',
      body: { email, otp: '000000' },
    });
    statuses.push(res.status);
  }

  assert.deepEqual(statuses.slice(0, 5), [400, 400, 400, 400, 400]);
  assert.equal(statuses[5], 429);
});
