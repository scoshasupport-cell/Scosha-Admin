const { env } = require('../config/env');
const logger = require('./logger');

/**
 * OTP / verification codes may be written to the server log only in development.
 * Production and test must never receive the plaintext code.
 */
function canLogDevOtp() {
  return env.isDev === true;
}

function logDevEmailOtp(email, otp) {
  if (!canLogDevOtp()) return;
  logger.info(`[DEV OTP] ${email} => ${otp}`);
}

function logDevPhoneOtp(phone, otp) {
  if (!canLogDevOtp()) return;
  logger.info(`[DEV PHONE OTP] ****${String(phone || '').slice(-4)} => ${otp}`);
}

module.exports = {
  canLogDevOtp,
  logDevEmailOtp,
  logDevPhoneOtp,
};
