import { logger } from './logger.js';
import { config } from './config.js';
import { loadQueue, saveQueue } from './store.js';

export function createQueue({ deliver, isConnected }) {
  let items = [];
  let timer = null;
  let flushing = false;

  async function persist() {
    await saveQueue(items);
  }

  async function load() {
    items = await loadQueue();
  }

  async function enqueue(job) {
    items.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      createdAt: Date.now(),
      attempts: 0,
      ...job,
    });
    await persist();
    logger.info({ queued: items.length }, 'queued WhatsApp message');
  }

  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      const now = Date.now();
      const remaining = [];
      for (const job of items) {
        if (now - job.createdAt > config.queueMaxAgeMs) {
          logger.warn({ id: job.id }, 'dropping WhatsApp message after retry window');
          continue;
        }
        if (!isConnected()) {
          remaining.push(job);
          continue;
        }
        try {
          await deliver(job.text, { alertNumbers: job.alertNumbers || [] });
        } catch (error) {
          job.attempts += 1;
          job.lastError = error.message;
          remaining.push(job);
          logger.warn({ err: error.message, id: job.id }, 'WhatsApp send failed; will retry');
        }
      }
      items = remaining;
      await persist();
    } finally {
      flushing = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      flush().catch((error) => logger.warn({ err: error.message }, 'queue flush failed'));
    }, config.queueRetryMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function sendOrQueue(job) {
    if (isConnected()) {
      try {
        const result = await deliver(job.text, { alertNumbers: job.alertNumbers || [] });
        return { queued: false, ...result };
      } catch (error) {
        logger.warn({ err: error.message }, 'immediate WhatsApp send failed; queueing');
      }
    }
    await enqueue(job);
    return { queued: true };
  }

  return { load, start, stop, flush, sendOrQueue, size: () => items.length };
}
