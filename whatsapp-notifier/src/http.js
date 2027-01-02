import crypto from 'node:crypto';
import http from 'node:http';
import { config } from './config.js';
import { logger } from './logger.js';
import { formatOrderMessage, formatTestMessage } from './format.js';
import { isInternationalPhone, normalizeInternational } from './phone.js';

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function authorized(req) {
  const header = String(req.headers['x-notifier-secret'] || '');
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const provided = header || bearer;
  const a = Buffer.from(provided);
  const b = Buffer.from(config.secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function httpError(error) {
  return {
    status: error.statusCode || 500,
    body: { success: false, message: error.message || 'Internal error' },
  };
}

export function createServer({ session, queue }) {
  return http.createServer(async (req, res) => {
    try {
      if (!authorized(req)) {
        return send(res, 401, { success: false, message: 'Unauthorized' });
      }

      const url = new URL(req.url, 'http://127.0.0.1');
      const route = `${req.method} ${url.pathname}`;

      if (route === 'GET /status') {
        return send(res, 200, { success: true, data: { ...session.getStatus(), queued: queue.size() } });
      }

      if (route === 'POST /pair') {
        const body = await readBody(req);
        const phone = normalizeInternational(body.phone);
        if (!phone) {
          return send(res, 400, { success: false, message: 'phone must be international format, e.g. +974…' });
        }
        const result = await session.pair(phone);
        return send(res, 200, { success: true, data: result });
      }

      if (route === 'POST /unlink') {
        const status = await session.unlink();
        return send(res, 200, { success: true, data: status });
      }

      if (route === 'POST /setup-group') {
        const body = await readBody(req);
        const groupName = String(body.groupName || 'SCOSHA Orders').trim();
        const participants = Array.isArray(body.participants) ? body.participants : [];
        const invalid = participants.filter((phone) => !isInternationalPhone(phone));
        if (invalid.length) {
          return send(res, 400, {
            success: false,
            message: 'Every participant must be international format, e.g. +961…',
            data: { invalid },
          });
        }
        const result = await session.setupGroup({
          groupName,
          participants: participants.map(normalizeInternational),
        });
        return send(res, 200, { success: true, data: result });
      }

      if (route === 'POST /send-order') {
        const body = await readBody(req);
        const order = body.order || body;
        const text = body.text || formatOrderMessage(order, { adminBase: body.adminBase });
        const alertNumbers = Array.isArray(body.alertNumbers) ? body.alertNumbers : [];
        const result = await queue.sendOrQueue({ text, alertNumbers, kind: 'order' });
        return send(res, result.queued ? 202 : 200, { success: true, data: result });
      }

      if (route === 'POST /test') {
        const body = await readBody(req);
        const text = body.text || formatTestMessage();
        const alertNumbers = Array.isArray(body.alertNumbers) ? body.alertNumbers : [];
        const result = await queue.sendOrQueue({ text, alertNumbers, kind: 'test' });
        return send(res, result.queued ? 202 : 200, { success: true, data: result });
      }

      return send(res, 404, { success: false, message: 'Not found' });
    } catch (error) {
      logger.warn({ err: error.message, path: req.url }, 'notifier request failed');
      const mapped = httpError(error);
      return send(res, mapped.status, mapped.body);
    }
  });
}
