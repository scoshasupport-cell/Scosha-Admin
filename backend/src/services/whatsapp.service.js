const { env } = require('../config/env');
const { ApiError } = require('../utils/ApiError');
const logger = require('../utils/logger');
const { formatOrderMessage } = require('../utils/whatsappOrderMessage');
const { normalizeInternational } = require('../utils/phone');

function notifierConfig() {
  return {
    url: String(process.env.WHATSAPP_NOTIFIER_URL || env.WHATSAPP_NOTIFIER_URL || 'http://127.0.0.1:5055').replace(
      /\/$/,
      ''
    ),
    secret: String(process.env.WHATSAPP_NOTIFIER_SECRET || env.WHATSAPP_NOTIFIER_SECRET || ''),
    timeoutMs: Number(process.env.WHATSAPP_NOTIFIER_TIMEOUT_MS || env.WHATSAPP_NOTIFIER_TIMEOUT_MS || 8000),
  };
}

function adminBaseUrl() {
  const raw = env.ADMIN_URL || 'https://scosha.shop/admin';
  return String(raw).replace(/\/$/, '');
}

function parseAlertNumbers(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map(normalizeInternational).filter(Boolean))];
}

async function notifierRequest(pathname, { method = 'GET', body, timeoutMs } = {}) {
  const { url, secret, timeoutMs: defaultTimeout } = notifierConfig();
  if (!secret) {
    throw ApiError.serviceUnavailable(
      'WhatsApp notifier secret is not configured on the server',
      null,
      'WHATSAPP_NOT_CONFIGURED'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || defaultTimeout);
  try {
    const res = await fetch(`${url}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Notifier-Secret': secret,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const message = json?.message || `WhatsApp notifier returned ${res.status}`;
      throw new ApiError(res.status >= 500 ? 503 : res.status, message, json?.data || null, 'WHATSAPP_NOTIFIER_ERROR');
    }
    return json?.data ?? json;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const aborted = error.name === 'AbortError';
    throw ApiError.serviceUnavailable(
      aborted ? 'WhatsApp notifier timed out' : 'WhatsApp notifier is unreachable',
      null,
      'WHATSAPP_NOTIFIER_DOWN'
    );
  } finally {
    clearTimeout(timer);
  }
}

async function getStatus() {
  return notifierRequest('/status', { timeoutMs: 4000 });
}

async function pair(phone) {
  const normalized = normalizeInternational(phone);
  if (!normalized) {
    throw ApiError.badRequest('Enter the spare phone in international format, for example +961…');
  }
  return notifierRequest('/pair', { method: 'POST', body: { phone: normalized }, timeoutMs: 12000 });
}

async function unlink() {
  return notifierRequest('/unlink', { method: 'POST', body: {}, timeoutMs: 15000 });
}

async function setupGroup({ groupName, participants }) {
  return notifierRequest('/setup-group', {
    method: 'POST',
    body: { groupName, participants },
    timeoutMs: 30000,
  });
}

async function sendTest(settings) {
  return notifierRequest('/test', {
    method: 'POST',
    body: {
      alertNumbers: parseAlertNumbers(settings?.whatsappAlertNumbers),
      text: undefined,
    },
    timeoutMs: 15000,
  });
}

async function sendOrder(order, settings) {
  const text = formatOrderMessage(order, { adminBase: adminBaseUrl() });
  return notifierRequest('/send-order', {
    method: 'POST',
    body: {
      order,
      text,
      alertNumbers: parseAlertNumbers(settings?.whatsappAlertNumbers),
      adminBase: adminBaseUrl(),
    },
    timeoutMs: 8000,
  });
}

function notifyWhatsAppOfNewOrder(order, settings) {
  setImmediate(async () => {
    try {
      if (!settings?.whatsappAlertsEnabled) return;
      if (!notifierConfig().secret) {
        logger.warn('WhatsApp alerts enabled but WHATSAPP_NOTIFIER_SECRET is empty');
        return;
      }
      await sendOrder(order, settings);
    } catch (error) {
      logger.warn('WhatsApp order alert failed', {
        orderId: order?.id,
        message: error.message,
      });
    }
  });
}

module.exports = {
  getStatus,
  pair,
  unlink,
  setupGroup,
  sendTest,
  sendOrder,
  notifyWhatsAppOfNewOrder,
  parseAlertNumbers,
  notifierConfig,
};
