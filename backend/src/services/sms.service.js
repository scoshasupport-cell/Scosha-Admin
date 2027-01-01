const { env } = require('../config/env');
const logger = require('../utils/logger');

/**
 * Pluggable SMS sender for phone OTP.
 *
 * Supported when configured:
 *   TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM_NUMBER
 *
 * No credentials are invented. When unset, sendSms reports skipped/not configured.
 */
function isSmsConfigured() {
  return Boolean(
    env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      env.TWILIO_FROM_NUMBER
  );
}

function formatE164(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (String(phone).trim().startsWith('+')) return `+${digits}`;
  // Default: assume already includes country code digits
  return `+${digits}`;
}

/**
 * @returns {Promise<{ success: boolean, skipped?: boolean, configured: boolean, message?: string, provider?: string }>}
 */
async function sendSms({ to, body }) {
  const configured = isSmsConfigured();
  if (!configured) {
    return {
      success: false,
      skipped: true,
      configured: false,
      message: 'SMS provider not configured (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER)',
    };
  }

  const toE164 = formatE164(to);
  if (!toE164 || toE164.length < 10) {
    return { success: false, configured: true, message: 'Invalid phone number for SMS' };
  }

  const accountSid = env.TWILIO_ACCOUNT_SID;
  const authToken = env.TWILIO_AUTH_TOKEN;
  const from = env.TWILIO_FROM_NUMBER;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

  try {
    const params = new URLSearchParams({
      To: toE164,
      From: from,
      Body: String(body || '').slice(0, 1600),
    });
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      logger.warn('Twilio SMS failed', { status: res.status, body: errText.slice(0, 200) });
      return {
        success: false,
        configured: true,
        provider: 'twilio',
        message: `SMS provider returned ${res.status}`,
      };
    }
    return { success: true, configured: true, provider: 'twilio' };
  } catch (err) {
    logger.warn('Twilio SMS error', { message: err.message });
    return {
      success: false,
      configured: true,
      provider: 'twilio',
      message: err.message || 'SMS send failed',
    };
  }
}

async function sendPhoneOtpSms({ phone, otp, name }) {
  const who = name ? String(name).split(' ')[0] : 'there';
  return sendSms({
    to: phone,
    body: `SCOSHA: Hi ${who}, your verification code is ${otp}. It expires in 10 minutes. Do not share this code.`,
  });
}

module.exports = {
  isSmsConfigured,
  sendSms,
  sendPhoneOtpSms,
  formatE164,
};
