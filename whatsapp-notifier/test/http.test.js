import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/http.js';
import { config } from '../src/config.js';

config.secret = 'test-secret-value-16';

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

test('rejects requests without the shared secret and reports disconnected status', async () => {
  const session = {
    getStatus: () => ({
      status: 'disconnected',
      linkedNumber: null,
      groupName: null,
      groupJid: null,
      lastError: null,
      lastMessageAt: null,
    }),
  };
  const queue = { size: () => 0, sendOrQueue: async () => ({ queued: true }) };
  const server = createServer({ session, queue });
  const port = await listen(server);

  const denied = await fetch(`http://127.0.0.1:${port}/status`);
  assert.equal(denied.status, 401);

  const ok = await fetch(`http://127.0.0.1:${port}/status`, {
    headers: { 'X-Notifier-Secret': config.secret },
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.data.status, 'disconnected');

  await new Promise((resolve) => server.close(resolve));
});

test('queues an order when WhatsApp is disconnected', async () => {
  const jobs = [];
  const session = { getStatus: () => ({ status: 'disconnected' }) };
  const queue = {
    size: () => jobs.length,
    sendOrQueue: async (job) => {
      jobs.push(job);
      return { queued: true };
    },
  };
  const server = createServer({ session, queue });
  const port = await listen(server);

  const res = await fetch(`http://127.0.0.1:${port}/send-order`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Notifier-Secret': config.secret,
    },
    body: JSON.stringify({
      order: { id: 7, orderNumber: 'SCO-1', items: [], total: 10 },
    }),
  });
  assert.equal(res.status, 202);
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].text, /New order #SCO-1/);

  await new Promise((resolve) => server.close(resolve));
});
