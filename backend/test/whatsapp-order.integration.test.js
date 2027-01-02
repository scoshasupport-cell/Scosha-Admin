const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.WHATSAPP_NOTIFIER_SECRET = 'test-whatsapp-secret-16';

const h = require('./helpers');

let mockServer = null;
let mockPort = null;
const received = [];
let mockMode = 'ok';

function startMock() {
  return new Promise((resolve) => {
    mockServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        received.push({
          method: req.method,
          url: req.url,
          secret: req.headers['x-notifier-secret'],
          body,
        });
        if (mockMode === 'down') {
          req.socket.destroy();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, data: { queued: false } }));
      });
    });
    mockServer.listen(0, '127.0.0.1', () => {
      mockPort = mockServer.address().port;
      process.env.WHATSAPP_NOTIFIER_URL = `http://127.0.0.1:${mockPort}`;
      resolve();
    });
  });
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function setWhatsAppSettings(data) {
  const current = await h.prisma.setting.findFirst();
  if (!current) {
    await h.prisma.setting.create({ data });
    return;
  }
  await h.prisma.setting.update({ where: { id: current.id }, data });
}

test.before(async () => {
  await startMock();
  await h.startApp();
});

test.after(async () => {
  await setWhatsAppSettings({
    whatsappAlertsEnabled: false,
    whatsappSenderNumber: null,
    whatsappAlertNumbers: [],
    whatsappGroupName: 'SCOSHA Orders',
  });
  await h.cleanup();
  await h.stopApp();
  if (mockServer) await new Promise((resolve) => mockServer.close(resolve));
  await h.prisma.$disconnect();
});

test('disabled WhatsApp alerts do not call the notifier', async () => {
  received.length = 0;
  mockMode = 'ok';
  await setWhatsAppSettings({ whatsappAlertsEnabled: false });

  const { user, address, token } = await h.createCustomer();
  const { variants } = await h.createCatalog({ variants: [{ price: 20, stock: 5 }] });
  await h.addToCart(user.id, variants[0], 1);

  const res = await h.api('/orders', {
    method: 'POST',
    token,
    body: { addressId: address.id, deliveryMethod: 'standard' },
  });
  assert.equal(res.status, 201, res.text);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(received.filter((row) => row.url === '/send-order').length, 0);
});

test('enabled WhatsApp alerts post the order to the notifier without blocking checkout', async () => {
  received.length = 0;
  mockMode = 'ok';
  await setWhatsAppSettings({
    whatsappAlertsEnabled: true,
    whatsappAlertNumbers: ['+15550001111'],
    whatsappGroupName: 'SCOSHA Orders',
  });

  const { user, address, token } = await h.createCustomer();
  const { variants } = await h.createCatalog({ variants: [{ price: 20, stock: 5 }] });
  await h.addToCart(user.id, variants[0], 1);

  const started = Date.now();
  const res = await h.api('/orders', {
    method: 'POST',
    token,
    body: { addressId: address.id, deliveryMethod: 'standard', notes: 'ring twice' },
  });
  assert.equal(res.status, 201, res.text);
  assert.ok(Date.now() - started < 5000);

  await waitFor(() => received.some((row) => row.url === '/send-order'));
  const call = received.find((row) => row.url === '/send-order');
  assert.ok(call, 'notifier should receive the order');
  assert.equal(call.secret, 'test-whatsapp-secret-16');
  assert.equal(call.body.order.orderNumber, res.json.data.orderNumber);
  assert.match(call.body.text, /New order #/);
  assert.match(call.body.text, /\/admin\/orders\//);
});

test('order still succeeds when the WhatsApp notifier is down', async () => {
  received.length = 0;
  mockMode = 'ok';
  process.env.WHATSAPP_NOTIFIER_URL = 'http://127.0.0.1:1';
  await setWhatsAppSettings({ whatsappAlertsEnabled: true });

  const { user, address, token } = await h.createCustomer();
  const { variants } = await h.createCatalog({ variants: [{ price: 18, stock: 4 }] });
  await h.addToCart(user.id, variants[0], 1);

  const res = await h.api('/orders', {
    method: 'POST',
    token,
    body: { addressId: address.id, deliveryMethod: 'standard' },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.data.status, 'pending');

  process.env.WHATSAPP_NOTIFIER_URL = `http://127.0.0.1:${mockPort}`;
});
