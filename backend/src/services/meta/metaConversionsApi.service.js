/**
 * Meta Conversions API (server-side events).
 * Complements the browser Pixel; uses the same dataset/Pixel ID.
 *
 * Docs: https://developers.facebook.com/docs/marketing-api/conversions-api
 *
 * Enabled when META_PIXEL_ID + (META_CAPI_ACCESS_TOKEN || META_ACCESS_TOKEN) are set.
 * Never throws into the order path — failures are logged only.
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { META_GRAPH_API_DEFAULT_VERSION } = require('./metaConstants');
const logger = require('../../utils/logger');

function graphBase() {
  const version = env.META_GRAPH_API_VERSION || META_GRAPH_API_DEFAULT_VERSION;
  return `https://graph.facebook.com/${version}`;
}

function pixelId() {
  return String(env.META_PIXEL_ID || '').trim();
}

function accessToken() {
  return String(env.META_CAPI_ACCESS_TOKEN || env.META_ACCESS_TOKEN || '').trim();
}

function isConfigured() {
  return Boolean(pixelId() && accessToken());
}

function sha256(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase();
  if (!normalized) return undefined;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function digitsOnlyPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  return d || undefined;
}

/** Match Meta catalog retailer ids (sku → v-{id} → p-{id}). */
function retailerId({ sku, variantId, productId }) {
  const s = String(sku || '').trim();
  if (s) return s.slice(0, 100);
  if (variantId != null && String(variantId) !== '') return `v-${variantId}`;
  if (productId != null && String(productId) !== '') return `p-${productId}`;
  return undefined;
}

function buildUserData({ email, phone, firstName, lastName, city, state, zip, country, clientIp, userAgent, fbp, fbc, externalId }) {
  const user_data = {};
  const em = sha256(email);
  if (em) user_data.em = [em];
  const ph = sha256(digitsOnlyPhone(phone));
  if (ph) user_data.ph = [ph];
  const fn = sha256(firstName);
  if (fn) user_data.fn = [fn];
  const ln = sha256(lastName);
  if (ln) user_data.ln = [ln];
  const ct = sha256(city);
  if (ct) user_data.ct = [ct];
  const st = sha256(state);
  if (st) user_data.st = [st];
  const zp = sha256(String(zip || '').replace(/\s+/g, ''));
  if (zp) user_data.zp = [zp];
  const countryNorm = String(country || '')
    .trim()
    .toLowerCase();
  // Meta expects ISO 2-letter when possible; hash if longer free-text
  if (countryNorm.length === 2) {
    user_data.country = [sha256(countryNorm)];
  } else if (countryNorm) {
    user_data.country = [sha256(countryNorm)];
  }
  if (externalId) user_data.external_id = [sha256(String(externalId))];
  if (clientIp) user_data.client_ip_address = clientIp;
  if (userAgent) user_data.client_user_agent = userAgent;
  if (fbp) user_data.fbp = fbp;
  if (fbc) user_data.fbc = fbc;
  return user_data;
}

async function sendEvents(events) {
  if (!isConfigured() || !events?.length) {
    return { skipped: true, reason: 'not_configured' };
  }

  const url = new URL(`${graphBase()}/${pixelId()}/events`);
  const body = {
    data: events,
    partner_agent: 'scosha-capi',
  };
  const testCode = String(env.META_CAPI_TEST_EVENT_CODE || '').trim();
  if (testCode) body.test_event_code = testCode;

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken()}`,
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const message = json?.error?.message || `Meta CAPI HTTP ${res.status}`;
    const err = new Error(message);
    err.code = 'META_CAPI_ERROR';
    err.status = res.status;
    err.details = json?.error || json;
    throw err;
  }

  return json;
}

/**
 * Fire Purchase after checkout (best-effort, non-blocking caller).
 * event_id matches browser Pixel: purchase_{orderId} for deduplication.
 */
async function trackPurchase({ order, user, request = {} }) {
  if (!isConfigured()) return { skipped: true };

  const items = Array.isArray(order?.items) ? order.items : [];
  // Match feed item_group_id (product id) — same as browser Pixel product_group events
  const contentIds = [
    ...new Set(
      items
        .map((item) => (item.productId != null ? String(item.productId) : ''))
        .filter(Boolean)
    ),
  ];

  const addr = order.shippingAddress || {};
  const email = addr.email || order.shipEmail || user?.email || '';
  const phone = addr.phone || order.shipPhone || user?.phone || '';
  const name = String(addr.name || user?.name || '').trim();
  const [firstName, ...rest] = name.split(/\s+/);
  const lastName = rest.join(' ');

  const orderKey = String(order.id ?? order._id ?? order.orderNumber ?? '');
  const event = {
    event_name: 'Purchase',
    event_time: Math.floor(Date.now() / 1000),
    event_id: orderKey ? `purchase_${orderKey}` : undefined,
    event_source_url: `${String(env.STOREFRONT_URL || '').replace(/\/$/, '')}/order-confirmation/${encodeURIComponent(orderKey || order.orderNumber || '')}`,
    action_source: 'website',
    user_data: buildUserData({
      email,
      phone,
      firstName,
      lastName,
      city: addr.city,
      state: addr.state,
      zip: addr.zip || addr.postalCode,
      country: addr.country,
      clientIp: request.clientIp,
      userAgent: request.userAgent,
      fbp: request.fbp,
      fbc: request.fbc,
      externalId: user?.id,
    }),
    custom_data: {
      currency: 'USD',
      value: Number(order.total) || 0,
      content_type: 'product_group',
      content_ids: contentIds,
      num_items: items.reduce((s, i) => s + (Number(i.quantity) || 0), 0),
      order_id: order.orderNumber || orderKey,
    },
  };

  return sendEvents([event]);
}

/** Fire-and-forget wrapper for the order path. */
function trackPurchaseAsync(payload) {
  if (!isConfigured()) return;
  setImmediate(() => {
    trackPurchase(payload).catch((err) => {
      logger.warn('Meta CAPI Purchase failed', {
        message: err.message,
        code: err.code,
        status: err.status,
      });
    });
  });
}

module.exports = {
  isConfigured,
  sendEvents,
  trackPurchase,
  trackPurchaseAsync,
  retailerId,
  buildUserData,
};
