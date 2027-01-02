const crypto = require('crypto');
const { env } = require('../config/env');

function generateOtp(length = 6) {
  const max = 10 ** length;
  const num = crypto.randomInt(0, max);
  return String(num).padStart(length, '0');
}

function otpPepper() {
  return env.JWT_ACCESS_SECRET || 'scosha-otp-pepper';
}

/** One-way hash for OTP storage (never store plaintext). */
function hashOtp(otp) {
  return crypto.createHmac('sha256', otpPepper()).update(String(otp || '')).digest('hex');
}

function timingSafeEqualHex(a, b) {
  // Always compare 32-byte digests so length differences do not short-circuit.
  const left = Buffer.alloc(32);
  const right = Buffer.alloc(32);
  const leftBuf = Buffer.from(String(a || ''), 'hex');
  const rightBuf = Buffer.from(String(b || ''), 'hex');
  leftBuf.copy(left, 0, 0, Math.min(32, leftBuf.length));
  rightBuf.copy(right, 0, 0, Math.min(32, rightBuf.length));
  const same = crypto.timingSafeEqual(left, right);
  return same && leftBuf.length === 32 && rightBuf.length === 32;
}

/**
 * Accepts hashed (new) or legacy plaintext (migration window) stored OTP.
 * Comparison is constant-time over the HMAC digests.
 */
function verifyStoredOtp(stored, provided) {
  if (!stored || provided == null) return false;
  const incomingHash = hashOtp(String(provided).trim());
  const storedValue = String(stored);
  const storedIsHash = storedValue.length === 64 && /^[a-f0-9]+$/i.test(storedValue);
  const expectedHash = storedIsHash ? storedValue.toLowerCase() : hashOtp(storedValue);
  return timingSafeEqualHex(expectedHash, incomingHash);
}

module.exports = { generateOtp, hashOtp, verifyStoredOtp };
