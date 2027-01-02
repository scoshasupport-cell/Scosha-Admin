import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

const secret = String(process.env.WHATSAPP_NOTIFIER_SECRET || '').trim();

export const config = {
  host: '127.0.0.1',
  port: intEnv('WHATSAPP_NOTIFIER_PORT', 5055),
  secret,
  dataDir: process.env.WHATSAPP_SESSION_DIR || '/var/lib/scosha-whatsapp',
  logLevel: process.env.WHATSAPP_LOG_LEVEL || 'info',
  queueRetryMs: intEnv('WHATSAPP_QUEUE_RETRY_MS', 5000),
  queueMaxAgeMs: intEnv('WHATSAPP_QUEUE_MAX_AGE_MS', 15 * 60 * 1000),
  pairTimeoutMs: intEnv('WHATSAPP_PAIR_TIMEOUT_MS', 25000),
  rootDir,
};

export function assertConfig() {
  if (!config.secret || config.secret.length < 16) {
    throw new Error('WHATSAPP_NOTIFIER_SECRET must be set to at least 16 characters');
  }
}
