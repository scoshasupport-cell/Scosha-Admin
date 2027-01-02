const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { generateOtp, hashOtp, verifyStoredOtp } = require('./otp');

describe('otp utils', () => {
  it('generates zero-padded numeric OTP of requested length', () => {
    for (let i = 0; i < 20; i += 1) {
      const otp = generateOtp(6);
      assert.match(otp, /^\d{6}$/);
    }
  });

  it('hashes OTP and verifies correctly', () => {
    const otp = '123456';
    const hashed = hashOtp(otp);
    assert.equal(hashed.length, 64);
    assert.equal(verifyStoredOtp(hashed, otp), true);
    assert.equal(verifyStoredOtp(hashed, '000000'), false);
  });

  it('accepts legacy plaintext stored OTP during migration window', () => {
    assert.equal(verifyStoredOtp('654321', '654321'), true);
    assert.equal(verifyStoredOtp('654321', '000000'), false);
  });

  it('rejects missing, truncated, or mismatched stored OTP values', () => {
    assert.equal(verifyStoredOtp('', '123456'), false);
    assert.equal(verifyStoredOtp(null, '123456'), false);
    assert.equal(verifyStoredOtp(hashOtp('123456'), null), false);
    assert.equal(verifyStoredOtp(hashOtp('123456').slice(0, 32), '123456'), false);
    assert.equal(verifyStoredOtp(hashOtp('123456'), '123456'), true);
  });
});
