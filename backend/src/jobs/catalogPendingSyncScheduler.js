/**
 * Periodically drains products marked meta.syncStatus=pending via Catalog Batch API.
 * Covers missed fire-and-forget syncs after admin saves.
 */
const { env } = require('../config/env');
const logger = require('../utils/logger');
const { prisma } = require('../config/prisma');
const metaCatalogApi = require('../services/meta/metaCatalogApi.service');
const { META_SYNC_STATUS } = require('../services/meta/metaConstants');

const INTERVAL_MS = 3 * 60 * 1000;
const BATCH_LIMIT = 25;
let timer = null;
let running = false;

function parseMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...raw };
}

async function tick() {
  if (!metaCatalogApi.isAutoSyncEnabled()) return;
  if (running) return;
  running = true;
  try {
    const recent = await prisma.product.findMany({
      select: { id: true, meta: true, status: true, vipEarlyAccess: true },
      orderBy: { updatedAt: 'desc' },
      take: 400,
    });
    const pendingIds = [];
    for (const p of recent) {
      const meta = parseMeta(p.meta);
      if (meta.syncStatus === META_SYNC_STATUS.PENDING) {
        pendingIds.push(p.id);
      }
      if (pendingIds.length >= BATCH_LIMIT) break;
    }
    if (!pendingIds.length) return;

    logger.info('catalogPendingSync: draining', { count: pendingIds.length });
    let ok = 0;
    let failed = 0;
    for (const id of pendingIds) {
      const result = await metaCatalogApi.syncProduct(id);
      if (result?.success) ok += 1;
      else failed += 1;
    }
    logger.info('catalogPendingSync: finished', { ok, failed });
  } catch (err) {
    logger.warn('catalogPendingSync tick failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    running = false;
  }
}

function startCatalogPendingSyncScheduler() {
  if (timer) return;
  if (!env.META_CATALOG_AUTO_SYNC) {
    logger.info('catalogPendingSyncScheduler: disabled (META_CATALOG_AUTO_SYNC)');
    return;
  }
  if (!metaCatalogApi.isConfigured()) {
    logger.info('catalogPendingSyncScheduler: waiting for META_CATALOG_ID + token');
    // Still start the timer — credentials may be added later without restart if process env
    // is not reloaded; after restart it will run. Timer checks isAutoSyncEnabled each tick.
  }

  const boot = setTimeout(() => {
    tick().catch(() => {});
  }, 45_000);
  boot.unref?.();

  timer = setInterval(() => {
    tick().catch(() => {});
  }, INTERVAL_MS);
  timer.unref?.();

  logger.info('catalogPendingSyncScheduler: started', { intervalMs: INTERVAL_MS });
}

function stopCatalogPendingSyncScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  startCatalogPendingSyncScheduler,
  stopCatalogPendingSyncScheduler,
  tick,
};
