const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { prisma } = require('../config/prisma');
const { env } = require('../config/env');
const { sendEmail, sendEmailAsync } = require('../config/email');
const { ApiError } = require('../utils/ApiError');
const { generateOtp, hashOtp, verifyStoredOtp } = require('../utils/otp');
const { sendPhoneOtpSms, isSmsConfigured } = require('./sms.service');
const { USER_STATUS, ARCHIVED_LOGIN_MESSAGE } = require('../constants/commerce');
const logger = require('../utils/logger');

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const EMAIL_SEND_FAILED_MESSAGE =
  "We couldn't send the code. Please try again in a minute or contact us.";
const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  compareToken,
  generateResetToken,
} = require('../utils/tokens');
const { otpEmail, verifyEmailPageUrl } = require('../templates/otpEmail');
const { logDevEmailOtp, logDevPhoneOtp } = require('../utils/devOtpLog');
const { welcomeEmail } = require('../templates/welcomeEmail');
const { forgotPasswordEmail } = require('../templates/forgotPasswordEmail');

function assertCustomerCanSignIn(user) {
  if (!user) return;
  if (user.status === USER_STATUS.BANNED) {
    throw ApiError.forbidden('Account is banned');
  }
  if (user.status === USER_STATUS.ARCHIVED || user.status === USER_STATUS.DELETED) {
    throw ApiError.forbidden(ARCHIVED_LOGIN_MESSAGE);
  }
}

function sanitizeUser(user) {
  const obj = { ...user };
  if (obj.id != null) {
    obj.id = String(obj.id);
    obj._id = obj.id;
  }
  delete obj.passwordHash;
  delete obj.refreshTokenHash;
  delete obj.otpCode;
  delete obj.otpExpiry;
  delete obj.resetPasswordToken;
  delete obj.resetPasswordExpiry;
  delete obj.googleId;
  delete obj.tokenVersion;
  return obj;
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits : '';
}

async function findUserByPhone(phone, select) {
  const digits = normalizePhone(phone);
  if (!digits) return null;
  const exact = await prisma.user.findFirst({
    where: {
      OR: [{ phone: digits }, { phone: `+${digits}` }, { phone: String(phone || '').trim() }],
    },
    select,
  });
  if (exact) return exact;
  const tail = digits.slice(-8);
  const candidates = await prisma.user.findMany({
    where: { phone: { contains: tail } },
    select,
    take: 8,
  });
  const matched = candidates.filter((user) => {
    const stored = normalizePhone(user.phone);
    return stored === digits || stored.endsWith(digits) || digits.endsWith(stored);
  });
  return matched.length === 1 ? matched[0] : null;
}

async function issueCustomerTokens(user, { expectedRefreshHash } = {}) {
  const userId = Number(user.id);
  assertCustomerCanSignIn(user);
  let tokenVersion = user.tokenVersion;
  if (tokenVersion == null) {
    const row = await prisma.user.findUnique({
      where: { id: userId },
      select: { tokenVersion: true },
    });
    if (!row) throw ApiError.unauthorized('User not found');
    tokenVersion = row.tokenVersion;
  }
  const payload = {
    id: String(userId),
    email: user.email || user.phone || '',
    role: 'customer',
    tv: tokenVersion,
  };
  const accessToken = generateAccessToken(payload, 'customer');
  const refreshToken = generateRefreshToken(payload, 'customer');
  const refreshTokenHash = await hashToken(refreshToken);
  const lastLogin = new Date();

  const where = { id: userId, tokenVersion };
  // Refresh rotation wins only if this request still holds the hash it verified.
  if (expectedRefreshHash) where.refreshTokenHash = expectedRefreshHash;
  const wrote = await prisma.user.updateMany({
    where,
    data: { refreshTokenHash, lastLogin },
  });
  if (wrote.count !== 1) throw ApiError.unauthorized('Session revoked');

  const updated = { refreshTokenHash, lastLogin, tokenVersion };

  return {
    accessToken,
    refreshToken,
    user: sanitizeUser({ ...user, ...updated }),
  };
}

async function register({ name, email, phone, password, gender, preferredSize, address }) {
  const normalizedEmail = email ? String(email).toLowerCase().trim() : null;
  const normalizedPhone = phone ? normalizePhone(phone) : null;
  if (!normalizedEmail && !normalizedPhone) {
    throw ApiError.badRequest('Email or phone is required');
  }

  if (normalizedEmail) {
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw ApiError.conflict('Email already registered');
    }
  }
  if (normalizedPhone) {
    const existingPhone = await findUserByPhone(normalizedPhone, { id: true });
    if (existingPhone) {
      throw ApiError.conflict('Phone number already registered');
    }
  }

  const customerRole = await prisma.role.findUnique({
    where: { name: 'Customer' },
  });
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_SALT_ROUNDS);
  const phoneOnly = Boolean(normalizedPhone && !normalizedEmail);
  const otp = generateOtp(6);
  const otpHash = hashOtp(otp);

  const genderValue =
    gender === 'women' || gender === 'men' || gender === 'unisex' ? gender : null;
  const sizeValue =
    preferredSize && String(preferredSize).trim() ? String(preferredSize).trim().slice(0, 20) : null;

  // Phone-only signup requires SMS in production so we never create unverified COD-ready accounts.
  if (phoneOnly && env.isProd && !isSmsConfigured()) {
    throw ApiError.serviceUnavailable(
      'Phone registration is temporarily unavailable. Configure SMS (Twilio) or register with email.',
      null,
      'SMS_NOT_CONFIGURED'
    );
  }

  const user = await prisma.user.create({
    data: {
      name,
      email: normalizedEmail,
      phone: normalizedPhone,
      passwordHash,
      roleId: customerRole?.id ?? null,
      isEmailVerified: false,
      isPhoneVerified: false,
      otpCode: otpHash,
      otpExpiry: new Date(Date.now() + OTP_TTL_MS),
      gender: genderValue,
      preferredSize: sizeValue,
    },
  });

  if (address?.line1 && address?.city && address?.state && address?.zip) {
    try {
      await prisma.address.create({
        data: {
          userId: user.id,
          name,
          phone: normalizedPhone || "",
          email: user.email,
          line1: address.line1,
          line2: address.line2 || null,
          city: address.city,
          state: address.state,
          zip: address.zip,
          country: address.country || 'US',
          isDefault: true,
        },
      });
    } catch (err) {
      logger.warn(`Could not save address during register for ${user.email}: ${err.message}`);
    }
  }

  if (phoneOnly) {
    const sms = await sendPhoneOtpSms({ phone: normalizedPhone, otp, name: user.name });
    if (!sms.success && !env.isDev && !env.isTest) {
      logger.warn(`Phone OTP SMS failed for ****${String(normalizedPhone).slice(-4)}: ${sms.message}`);
    }
    if (!sms.success) {
      logDevPhoneOtp(normalizedPhone, otp);
    }
    const payload = {
      phone: normalizedPhone,
      requiresPhoneVerification: true,
      smsConfigured: sms.configured,
      message: sms.success
        ? 'Registration successful. Enter the OTP sent to your phone.'
        : sms.configured
          ? 'Registration successful, but SMS could not be sent. Request a new code or contact support.'
          : 'Registration successful. SMS is not configured — use the OTP from the server log in non-production.',
    };
    if ((env.isDev || env.isTest) && !sms.success) payload.devOtp = otp;
    return payload;
  }

  const mailed = await sendEmail({
    to: user.email,
    subject: 'Verify your SCOSHA email',
    html: otpEmail({
      name: user.name,
      otp,
      email: user.email,
      verifyUrl: verifyEmailPageUrl(user.email),
    }),
  });

  const emailSent = Boolean(mailed.success);
  if (!emailSent && !mailed.skipped) {
    logger.warn(`OTP email failed for ${user.email}: ${mailed.message}`);
  }
  if (!emailSent) {
    logDevEmailOtp(user.email, otp);
  }

  const payload = {
    email: user.email,
    requiresEmailVerification: true,
    emailSent,
    message: emailSent
      ? 'Registration successful. Please verify the OTP sent to your email.'
      : EMAIL_SEND_FAILED_MESSAGE,
  };

  if (env.isDev && !emailSent) {
    payload.devOtp = otp;
  }

  return payload;
}

async function verifyEmail({ email, otp }) {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      passwordHash: true,
      isEmailVerified: true,
      isPhoneVerified: true,
      roleId: true,
      refreshTokenHash: true,
      tokenVersion: true,
      otpCode: true,
      otpExpiry: true,
      status: true,
      lastLogin: true,
      avatar: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!user) throw ApiError.notFound('User not found');
  assertCustomerCanSignIn(user);
  if (user.isEmailVerified) {
    throw ApiError.conflict('Email already verified. Please sign in.', 'EMAIL_ALREADY_VERIFIED');
  }
  if (!user.otpCode || !user.otpExpiry || user.otpExpiry < new Date()) {
    throw ApiError.badRequest('OTP expired. Please request a new one.');
  }
  if (!verifyStoredOtp(user.otpCode, otp)) {
    throw ApiError.badRequest('Invalid OTP');
  }

  const verified = await prisma.user.update({
    where: { id: user.id },
    data: {
      isEmailVerified: true,
      otpCode: null,
      otpExpiry: null,
    },
  });

  sendEmailAsync({
    to: verified.email,
    subject: 'Welcome to SCOSHA',
    html: welcomeEmail({ name: verified.name }),
  });

  return issueCustomerTokens(verified);
}

async function verifyPhone({ phone, otp }) {
  const user = await findUserByPhone(phone, {
    id: true,
    name: true,
    email: true,
    phone: true,
    passwordHash: true,
    isEmailVerified: true,
    isPhoneVerified: true,
    roleId: true,
    refreshTokenHash: true,
    tokenVersion: true,
    otpCode: true,
    otpExpiry: true,
    status: true,
    lastLogin: true,
    avatar: true,
    createdAt: true,
    updatedAt: true,
  });
  if (!user) throw ApiError.notFound('User not found');
  assertCustomerCanSignIn(user);
  if (user.isPhoneVerified) {
    throw ApiError.conflict('Phone already verified. Please sign in.', 'PHONE_ALREADY_VERIFIED');
  }
  if (!user.otpCode || !user.otpExpiry || user.otpExpiry < new Date()) {
    throw ApiError.badRequest('OTP expired. Please request a new one.');
  }
  if (!verifyStoredOtp(user.otpCode, otp)) {
    throw ApiError.badRequest('Invalid OTP');
  }

  // Consume OTP first so replay of the same code fails even under concurrency.
  const consumed = await prisma.user.updateMany({
    where: {
      id: user.id,
      otpCode: user.otpCode,
      isPhoneVerified: false,
    },
    data: {
      isPhoneVerified: true,
      otpCode: null,
      otpExpiry: null,
    },
  });
  if (consumed.count !== 1) {
    throw ApiError.badRequest('Invalid or already used OTP');
  }

  const verified = await prisma.user.findUnique({ where: { id: user.id } });
  return issueCustomerTokens(verified);
}

async function assertOtpCooldown(otpExpiry) {
  if (!otpExpiry) return;
  const sentAt = otpExpiry.getTime() - OTP_TTL_MS;
  const waitMs = OTP_RESEND_COOLDOWN_MS - (Date.now() - sentAt);
  if (waitMs > 0) {
    throw ApiError.badRequest(
      `Please wait ${Math.ceil(waitMs / 1000)}s before requesting another code.`
    );
  }
}

async function resendOtp({ email, phone }) {
  if (phone && !email) {
    return resendPhoneOtp({ phone });
  }
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: {
      id: true,
      name: true,
      email: true,
      isEmailVerified: true,
      otpCode: true,
      otpExpiry: true,
      status: true,
    },
  });
  if (!user) throw ApiError.notFound('User not found');
  assertCustomerCanSignIn(user);
  if (user.isEmailVerified) throw ApiError.badRequest('Email already verified');

  await assertOtpCooldown(user.otpExpiry);

  const otp = generateOtp(6);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      otpCode: hashOtp(otp),
      otpExpiry: new Date(Date.now() + OTP_TTL_MS),
    },
  });

  const mailed = await sendEmail({
    to: user.email,
    subject: 'Your SCOSHA verification code',
    html: otpEmail({
      name: user.name,
      otp,
      email: user.email,
      verifyUrl: verifyEmailPageUrl(user.email),
    }),
  });

  const emailSent = Boolean(mailed.success);
  if (!emailSent && !mailed.skipped) {
    logger.warn(`OTP resend failed for ${user.email}: ${mailed.message}`);
  }
  if (!emailSent) {
    logDevEmailOtp(user.email, otp);
  }

  const payload = {
    email: user.email,
    emailSent,
    message: emailSent ? 'OTP resent successfully' : EMAIL_SEND_FAILED_MESSAGE,
  };
  if (env.isDev && !emailSent) payload.devOtp = otp;
  return payload;
}

async function resendPhoneOtp({ phone }) {
  if (env.isProd && !isSmsConfigured()) {
    throw ApiError.serviceUnavailable(
      'SMS is not configured. Phone verification is unavailable.',
      null,
      'SMS_NOT_CONFIGURED'
    );
  }
  const user = await findUserByPhone(phone, {
    id: true,
    name: true,
    phone: true,
    isPhoneVerified: true,
    otpExpiry: true,
    status: true,
  });
  if (!user) throw ApiError.notFound('User not found');
  assertCustomerCanSignIn(user);
  if (user.isPhoneVerified) throw ApiError.badRequest('Phone already verified');

  await assertOtpCooldown(user.otpExpiry);

  const otp = generateOtp(6);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      otpCode: hashOtp(otp),
      otpExpiry: new Date(Date.now() + OTP_TTL_MS),
    },
  });

  const sms = await sendPhoneOtpSms({ phone: user.phone, otp, name: user.name });
  if (!sms.success) {
    logDevPhoneOtp(user.phone, otp);
  }

  const payload = {
    phone: user.phone,
    smsConfigured: sms.configured,
    message: sms.success
      ? 'OTP resent successfully'
      : sms.configured
        ? 'OTP generated but SMS failed. Try again shortly.'
        : 'OTP generated. SMS not configured — check server log in non-production.',
  };
  if ((env.isDev || env.isTest) && !sms.success) payload.devOtp = otp;
  return payload;
}

async function login({ email, phone, password }) {
  const select = {
    id: true,
    name: true,
    email: true,
    phone: true,
    googleId: true,
    passwordHash: true,
    isEmailVerified: true,
    isPhoneVerified: true,
    roleId: true,
    refreshTokenHash: true,
    tokenVersion: true,
    status: true,
    lastLogin: true,
    avatar: true,
    createdAt: true,
    updatedAt: true,
  };
  const user = email
    ? await prisma.user.findUnique({
        where: { email: email.toLowerCase() },
        select,
      })
    : await findUserByPhone(phone, select);
  if (!user) {
    throw ApiError.unauthorized(email ? 'Invalid email or password' : 'Invalid phone or password');
  }
  assertCustomerCanSignIn(user);

  const valid = user.passwordHash ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!valid) {
    throw ApiError.unauthorized(
      user.googleId
        ? 'Invalid password. You can also continue with Google.'
        : email
          ? 'Invalid email or password'
          : 'Invalid phone or password',
    );
  }
  if (email && !user.isEmailVerified) {
    throw ApiError.forbidden('Email verification required', [
      { field: 'email', code: 'EMAIL_UNVERIFIED', message: 'Verify your email before signing in' },
    ]);
  }
  // Phone-only: allow login even if unverified so legacy accounts are not locked out.
  // COD/checkout still requires isPhoneVerified (order middleware + storefront gate).
  // New phone registrations do not receive tokens until /auth/verify-phone succeeds.

  return issueCustomerTokens(user);
}

async function googleLogin({ accessToken }) {
  const clientId = env.GOOGLE_CLIENT_ID;
  if (!clientId) throw ApiError.badRequest('Google sign-in is not connected yet');

  const infoRes = await fetch(
    `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
  );
  const info = await infoRes.json().catch(() => ({}));
  if (!infoRes.ok || info.aud !== clientId) {
    throw ApiError.unauthorized('Google sign-in failed');
  }

  const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const profile = await profileRes.json().catch(() => ({}));
  const email = profile.email ? String(profile.email).toLowerCase() : '';
  const googleId = profile.sub ? String(profile.sub) : '';
  const verified = profile.email_verified === true || profile.email_verified === 'true';
  if (!profileRes.ok || !email || !googleId || !verified) {
    throw ApiError.unauthorized('Google did not share a verified email');
  }

  const customerRole = await prisma.role.findUnique({ where: { name: 'Customer' } });
  let user = await prisma.user.findUnique({ where: { googleId } });
  if (!user) user = await prisma.user.findUnique({ where: { email } });

  if (user) assertCustomerCanSignIn(user);

  if (!user) {
    const passwordHash = await bcrypt.hash(crypto.randomUUID(), env.BCRYPT_SALT_ROUNDS);
    user = await prisma.user.create({
      data: {
        name: profile.name || email.split('@')[0],
        email,
        googleId,
        passwordHash,
        roleId: customerRole?.id ?? null,
        isEmailVerified: true,
        avatar: profile.picture || null,
      },
    });
  } else if (!user.googleId) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        googleId,
        isEmailVerified: true,
        avatar: user.avatar || profile.picture || null,
        name: user.name || profile.name || email.split('@')[0],
      },
    });
  }

  return issueCustomerTokens(user);
}

async function refresh(refreshToken) {
  if (!refreshToken) throw ApiError.unauthorized('Refresh token required');

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  if (decoded.type !== 'customer') throw ApiError.unauthorized('Invalid token type');

  const user = await prisma.user.findUnique({
    where: { id: Number(decoded.id) },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      passwordHash: true,
      isEmailVerified: true,
      isPhoneVerified: true,
      roleId: true,
      refreshTokenHash: true,
      tokenVersion: true,
      status: true,
      lastLogin: true,
      avatar: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!user || user.status !== 'active') throw ApiError.unauthorized('User not found');

  const match = await compareToken(refreshToken, user.refreshTokenHash);
  if (!match) throw ApiError.unauthorized('Refresh token revoked');

  return issueCustomerTokens(user, { expectedRefreshHash: user.refreshTokenHash });
}

async function logout(userId) {
  await prisma.user.update({
    where: { id: Number(userId) },
    data: { refreshTokenHash: null, tokenVersion: { increment: 1 } },
  });
  return { message: 'Logged out' };
}

async function forgotPassword({ email }) {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      resetPasswordToken: true,
      resetPasswordExpiry: true,
    },
  });
  if (!user || user.status !== USER_STATUS.ACTIVE) {
    return { message: 'If that email exists, a reset link has been sent' };
  }

  const token = generateResetToken();
  await prisma.user.update({
    where: { id: user.id },
    data: {
      resetPasswordToken: await hashToken(token),
      resetPasswordExpiry: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const resetUrl = `${env.STOREFRONT_URL}/reset-password?token=${token}&email=${encodeURIComponent(user.email)}`;
  await sendEmail({
    to: user.email,
    subject: 'Reset your SCOSHA password',
    html: forgotPasswordEmail({ name: user.name, resetUrl }),
  });

  return { message: 'If that email exists, a reset link has been sent' };
}

async function resetPassword({ token, email, password }) {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      status: true,
      resetPasswordToken: true,
      resetPasswordExpiry: true,
    },
  });
  if (!user || !user.resetPasswordToken || !user.resetPasswordExpiry) {
    throw ApiError.badRequest('Invalid or expired reset token');
  }
  assertCustomerCanSignIn(user);
  if (user.resetPasswordExpiry < new Date()) {
    throw ApiError.badRequest('Reset token expired');
  }

  const match = await compareToken(token, user.resetPasswordToken);
  if (!match) throw ApiError.badRequest('Invalid or expired reset token');

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await bcrypt.hash(password, env.BCRYPT_SALT_ROUNDS),
      resetPasswordToken: null,
      resetPasswordExpiry: null,
      refreshTokenHash: null,
      tokenVersion: { increment: 1 },
    },
  });

  return { message: 'Password reset successful' };
}

async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await prisma.user.findUnique({
    where: { id: Number(userId) },
    select: {
      id: true,
      passwordHash: true,
    },
  });
  if (!user) throw ApiError.notFound('User not found');

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) throw ApiError.badRequest('Current password is incorrect');

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await bcrypt.hash(newPassword, env.BCRYPT_SALT_ROUNDS),
      refreshTokenHash: null,
      tokenVersion: { increment: 1 },
    },
  });

  return { message: 'Password changed successfully' };
}

async function getMe(userId) {
  const user = await prisma.user.findUnique({
    where: { id: Number(userId) },
    include: { role: true },
  });
  if (!user) throw ApiError.notFound('User not found');
  return sanitizeUser({ ...user, roleId: user.role });
}

module.exports = {
  register,
  verifyEmail,
  verifyPhone,
  resendOtp,
  resendPhoneOtp,
  login,
  googleLogin,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  changePassword,
  getMe,
  sanitizeUser,
};
