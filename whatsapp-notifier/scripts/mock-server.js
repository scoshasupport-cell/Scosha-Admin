/**
 * Local mock of the WhatsApp notifier HTTP API.
 * Used for admin screenshots and backend tests. Does not talk to WhatsApp.
 *
 *   WHATSAPP_NOTIFIER_SECRET=... WHATSAPP_MOCK_STATUS=disconnected node scripts/mock-server.js
 */
import http from 'node:http';

const host = '127.0.0.1';
const port = Number(process.env.WHATSAPP_NOTIFIER_PORT || 5055);
const secret = String(process.env.WHATSAPP_NOTIFIER_SECRET || 'local-dev-whatsapp-notifier-secret');

const state = {
  status: process.env.WHATSAPP_MOCK_STATUS || 'disconnected',
  linkedNumber: process.env.WHATSAPP_MOCK_NUMBER || null,
  groupName: process.env.WHATSAPP_MOCK_GROUP || 'SCOSHA Orders',
  groupJid: process.env.WHATSAPP_MOCK_GROUP_JID || null,
  lastError: null,
  lastMessageAt: null,
  pairingCode: null,
  fallbackDmNumbers: [],
  queued: 0,
};

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

function authorized(req) {
  return String(req.headers['x-notifier-secret'] || '') === secret;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (!authorized(req)) return send(res, 401, { success: false, message: 'Unauthorized' });
  const url = new URL(req.url, 'http://127.0.0.1');
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /status') {
    return send(res, 200, { success: true, data: { ...state } });
  }
  if (route === 'POST /pair') {
    const body = await readBody(req);
    state.status = 'pairing';
    state.linkedNumber = body.phone || state.linkedNumber;
    state.pairingCode = 'K7M2Q9LX';
    return send(res, 200, {
      success: true,
      data: { pairingCode: state.pairingCode, qr: 'mock-qr-payload', status: { ...state } },
    });
  }
  if (route === 'POST /unlink') {
    state.status = 'disconnected';
    state.linkedNumber = null;
    state.pairingCode = null;
    state.groupJid = null;
    return send(res, 200, { success: true, data: { ...state } });
  }
  if (route === 'POST /setup-group') {
    const body = await readBody(req);
    state.groupName = body.groupName || 'SCOSHA Orders';
    state.groupJid = '120363000000000000@g.us';
    return send(res, 200, {
      success: true,
      data: { groupName: state.groupName, groupJid: state.groupJid, failed: [], inviteLink: null, fallbackDmNumbers: [] },
    });
  }
  if (route === 'POST /send-order' || route === 'POST /test') {
    state.lastMessageAt = new Date().toISOString();
    return send(res, 200, { success: true, data: { queued: false, deliveredTo: [state.groupJid || 'dm'] } });
  }
  if (route === 'POST /mock/connected') {
    state.status = 'connected';
    state.pairingCode = null;
    state.linkedNumber = state.linkedNumber || '+15550001111';
    state.groupJid = state.groupJid || '120363000000000000@g.us';
    return send(res, 200, { success: true, data: { ...state } });
  }
  return send(res, 404, { success: false, message: 'Not found' });
});

server.listen(port, host, () => {
  console.log(`mock WhatsApp notifier on http://${host}:${port} status=${state.status}`);
});
