const { prisma } = require('../../config/prisma');
const { env } = require('../../config/env');
const { META_SYNC_STATUS } = require('./metaConstants');
const logger = require('../../utils/logger');

function parseMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...raw };
}

/**
 * Mark a product as pending for future Meta Catalog API sync.
 * Non-blocking: never throws into the caller path; safe inside product CRUD.
 */
async function markProductPending(productId, reason = 'product_updated') {
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return;

  try {
    const product = await prisma.product.findUnique({
      where: { id },
      select: { id: true, status: true, vipEarlyAccess: true, meta: true, updatedAt: true },
    });
    if (!product) return;

    const prev = parseMeta(product.meta);
    let syncStatus = META_SYNC_STATUS.PENDING;

    if (product.status !== 'active' || product.vipEarlyAccess) {
      syncStatus = META_SYNC_STATUS.EXCLUDED;
    }

    const next = {
      ...prev,
      syncStatus,
      lastPendingReason: reason,
      lastPendingAt: new Date().toISOString(),
    };

    // Preserve updatedAt — Meta bookkeeping must not look like a catalog edit in admin.
    await prisma.product.update({
      where: { id },
      data: { meta: next, updatedAt: product.updatedAt },
    });

    await prisma.metaSyncLog.create({
      data: {
        productId: id,
        action: 'mark_pending',
        status: syncStatus,
        message: reason,
      },
    });
  } catch (err) {
    logger.warn('metaSync.markProductPending failed', {
      productId: id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Fire-and-forget wrapper so CRUD responses stay fast. */
function scheduleMarkPending(productId, reason) {
  setImmediate(() => {
    markProductPending(productId, reason).catch(() => {});
  });
}

async function getFeedState() {
  try {
    return await prisma.metaFeedState.findUnique({ where: { id: 1 } });
  } catch {
    return null;
  }
}

async function countBySyncStatus() {
  const products = await prisma.product.findMany({
    select: { meta: true, status: true, vipEarlyAccess: true },
  });

  const counts = {
    pending: 0,
    synced: 0,
    failed: 0,
    excluded: 0,
    unset: 0,
  };

  for (const p of products) {
    const meta = parseMeta(p.meta);
    const status = meta.syncStatus;
    if (status && counts[status] !== undefined) {
      counts[status] += 1;
    } else if (p.status !== 'active' || p.vipEarlyAccess) {
      counts.excluded += 1;
    } else {
      counts.unset += 1;
    }
  }

  return counts;
}

async function listFailedProducts({ page = 1, limit = 20 } = {}) {
  const take = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (Math.max(1, Number(page) || 1) - 1) * take;

  // Json null filters vary by Prisma/MySQL version — scan recent rows and filter in app.
  const recent = await prisma.product.findMany({
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      meta: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
    take: 1000,
  });

  const failed = recent.filter((p) => parseMeta(p.meta).syncStatus === META_SYNC_STATUS.FAILED);
  const slice = failed.slice(skip, skip + take);

  return {
    items: slice.map((p) => {
      const meta = parseMeta(p.meta);
      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        status: p.status,
        syncStatus: meta.syncStatus,
        lastSyncError: meta.lastSyncError || null,
        lastSyncedAt: meta.lastSyncedAt || null,
        updatedAt: p.updatedAt,
      };
    }),
    total: failed.length,
    page: Math.max(1, Number(page) || 1),
    limit: take,
  };
}

async function listSyncLogs({ page = 1, limit = 50, status } = {}) {
  const take = Math.min(100, Math.max(1, Number(limit) || 50));
  const skip = (Math.max(1, Number(page) || 1) - 1) * take;
  const where = status ? { status: String(status) } : {};

  const [items, total] = await Promise.all([
    prisma.metaSyncLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
    }),
    prisma.metaSyncLog.count({ where }),
  ]);

  return {
    items,
    total,
    page: Math.max(1, Number(page) || 1),
    limit: take,
  };
}

function isDirectApiConfigured() {
  return Boolean(
    env.META_ACCESS_TOKEN &&
      env.META_CATALOG_ID &&
      env.META_CATALOG_FEED_ENABLED !== false
  );
}

function getIntegrationConfigSummary() {
  const feedEnabled = env.META_CATALOG_FEED_ENABLED !== false;
  const tokenConfigured = Boolean(env.META_CATALOG_FEED_TOKEN);
  const apiConfigured = Boolean(env.META_ACCESS_TOKEN && env.META_CATALOG_ID);
  const autoSyncEnabled = env.META_CATALOG_AUTO_SYNC !== false;
  const autoSyncReady = apiConfigured && autoSyncEnabled;

  let catalogAutoSyncNote = 'Catalog auto-sync is off until META_ACCESS_TOKEN and META_CATALOG_ID are set.';
  if (apiConfigured && !autoSyncEnabled) {
    catalogAutoSyncNote = 'Credentials are set but META_CATALOG_AUTO_SYNC=false — admin saves only mark pending.';
  } else if (autoSyncReady) {
    catalogAutoSyncNote =
      'Admin product create/update/archive pushes Meta Catalog Batch API sync automatically.';
  } else if (feedEnabled && tokenConfigured) {
    catalogAutoSyncNote =
      'Feed-only mode: Meta updates on the next scheduled catalog fetch. Set META_CATALOG_ID for instant sync.';
  }

  return {
    feedEnabled,
    feedTokenConfigured: tokenConfigured,
    storeUrl: env.STORE_URL || env.STOREFRONT_URL || null,
    currency: env.STORE_CURRENCY || null,
    graphApiVersion: env.META_GRAPH_API_VERSION || null,
    catalogIdConfigured: Boolean(env.META_CATALOG_ID),
    appIdConfigured: Boolean(env.META_APP_ID),
    accessTokenConfigured: Boolean(env.META_ACCESS_TOKEN),
    directApiConfigured: apiConfigured,
    catalogAutoSyncEnabled: autoSyncEnabled,
    catalogAutoSyncReady: autoSyncReady,
    catalogAutoSyncNote,
    /** Honest status: feed can be ready without Meta confirming catalog import. */
    catalogConnectionStatus: apiConfigured
      ? 'credentials_configured'
      : feedEnabled && tokenConfigured
        ? 'feed_only'
        : 'not_configured',
  };
}

module.exports = {
  markProductPending,
  scheduleMarkPending,
  getFeedState,
  countBySyncStatus,
  listFailedProducts,
  listSyncLogs,
  isDirectApiConfigured,
  getIntegrationConfigSummary,
  META_SYNC_STATUS,
};
