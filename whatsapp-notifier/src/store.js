import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { logger } from './logger.js';

const META_FILE = 'meta.json';
const QUEUE_FILE = 'queue.json';

const defaultMeta = () => ({
  groupJid: null,
  groupName: null,
  fallbackDmNumbers: [],
  lastError: null,
  lastMessageAt: null,
  linkedNumber: null,
});

async function ensureDir() {
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
}

async function readJson(file, fallback) {
  try {
    const raw = await fs.readFile(path.join(config.dataDir, file), 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      logger.warn({ err: error.message, file }, 'failed to read notifier state file');
    }
    return fallback;
  }
}

async function writeJson(file, value) {
  await ensureDir();
  const target = path.join(config.dataDir, file);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fs.rename(tmp, target);
}

export async function loadMeta() {
  await ensureDir();
  return { ...defaultMeta(), ...(await readJson(META_FILE, {})) };
}

export async function saveMeta(meta) {
  await writeJson(META_FILE, { ...defaultMeta(), ...meta });
}

export async function loadQueue() {
  const rows = await readJson(QUEUE_FILE, []);
  return Array.isArray(rows) ? rows : [];
}

export async function saveQueue(rows) {
  await writeJson(QUEUE_FILE, rows);
}

export async function wipeSessionFiles() {
  await ensureDir();
  const entries = await fs.readdir(config.dataDir);
  await Promise.all(
    entries.map((name) => fs.rm(path.join(config.dataDir, name), { recursive: true, force: true }))
  );
}

export function authDbPath() {
  return path.join(config.dataDir, 'session.db');
}

export function authFolderPath() {
  return path.join(config.dataDir, 'auth');
}
