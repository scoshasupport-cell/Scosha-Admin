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

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Accepts hashed (new) or legacy plaintext (migration window) stored OTP.
 */
function verifyStoredOtp(stored, provided) {
  if (!stored || provided == null) return false;
  const incoming = String(provided).trim();
  if (stored.length === 64 && /^[a-f0-9]+$/i.test(stored)) {
    return safeEqualHex(stored, hashOtp(incoming));
  }
  // Legacy plaintext OTP (pre-hash deploy) — compare in constant-ish time via hash
  return safeEqualHex(hashOtp(stored), hashOtp(incoming));
}

module.exports = { generateOtp, hashOtp, verifyStoredOtp };
