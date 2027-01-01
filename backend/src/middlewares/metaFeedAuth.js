const crypto = require('crypto');
const { env } = require('../config/env');
const { ApiError } = require('../utils/ApiError');
const logger = require('../utils/logger');

/**
 * Timing-safe string comparison that does not leak length via early return
 * when lengths differ (pads both sides to the same length).
 */
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  const len = Math.max(left.length, right.length, 1);
  const leftPad = Buffer.alloc(len);
  const rightPad = Buffer.alloc(len);
  left.copy(leftPad);
  right.copy(rightPad);
  const equal = crypto.timingSafeEqual(leftPad, rightPad);
  return equal && left.length === right.length;
}

function extractFeedToken(req) {
  const headerToken =
    req.get('x-catalog-feed-token') ||
    req.get('x-meta-feed-token') ||
    '';
  if (headerToken) return String(headerToken).trim();

  const auth = req.get('authorization') || '';
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }

  const q = req.query?.access_token || req.query?.token;
  if (q) return String(q).trim();

  return '';
}

/**
 * Protects the public Meta product feed.
 * - Disabled when META_CATALOG_FEED_ENABLED=false
 * - Requires META_CATALOG_FEED_TOKEN when set (recommended for production)
 */
function requireMetaFeedToken(req, _res, next) {
  if (env.META_CATALOG_FEED_ENABLED === false) {
    return next(ApiError.notFound('Meta product feed is disabled'));
  }

  const expected = env.META_CATALOG_FEED_TOKEN || '';
  if (!expected) {
    if (env.isProd) {
      logger.warn('Meta feed rejected: META_CATALOG_FEED_TOKEN missing in production');
      return next(ApiError.forbidden('Meta product feed is not configured'));
    }
    // Local/dev convenience when token not set yet
    return next();
  }

  const provided = extractFeedToken(req);
  if (!provided || !safeEqual(provided, expected)) {
    logger.warn('Meta feed auth failed', {
      ip: req.ip,
      path: req.originalUrl?.split('?')[0],
    });
    return next(ApiError.unauthorized('Invalid or missing feed access token'));
  }

  return next();
}

module.exports = {
  requireMetaFeedToken,
  safeEqual,
  extractFeedToken,
};
