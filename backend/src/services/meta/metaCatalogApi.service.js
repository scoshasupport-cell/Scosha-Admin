/**
 * Meta Catalog Batch API client (Graph API).
 *
 * Direct near-real-time sync is enabled only when META_ACCESS_TOKEN + META_CATALOG_ID
 * are present. This module never fakes a successful sync.
 *
 * Docs: https://developers.facebook.com/docs/marketing-api/catalog-batch
 */

const { env } = require('../../config/env');
const { prisma } = require('../../config/prisma');
const { META_GRAPH_API_DEFAULT_VERSION, META_SYNC_STATUS } = require('./metaConstants');
const { storeUrl, currencyCode, retailerIdForVariant } = require('./metaFeed.service');
const logger = require('../../utils/logger');

const MAX_BATCH = 50;
const MAX_RETRIES = 3;

function graphBase() {
  const version = env.META_GRAPH_API_VERSION || META_GRAPH_API_DEFAULT_VERSION;
  return `https://graph.facebook.com/${version}`;
}

function isConfigured() {
  return Boolean(env.META_ACCESS_TOKEN && env.META_CATALOG_ID);
}

/** Auto-sync on admin product saves when credentials exist (default on). */
function isAutoSyncEnabled() {
  if (!isConfigured()) return false;
  if (env.META_CATALOG_AUTO_SYNC === false) return false;
  return true;
}

/**
 * Fire-and-forget Catalog Batch sync after admin CRUD.
 * Never throws into the request path.
 */
function scheduleSyncProduct(productId, reason = 'product_updated') {
  if (!isAutoSyncEnabled()) return;
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return;
  setImmediate(() => {
    syncProduct(id)
      .then((result) => {
        if (result?.skipped) {
          logger.info('metaCatalog.autoSync skipped', { productId: id, reason, detail: result.reason });
          return;
        }
        if (result?.success) {
          logger.info('metaCatalog.autoSync ok', { productId: id, reason, archive: Boolean(result.archive) });
        } else {
          logger.warn('metaCatalog.autoSync failed', {
            productId: id,
            reason,
            error: result?.error || 'unknown',
          });
        }
      })
      .catch((err) => {
        logger.warn('metaCatalog.autoSync error', {
          productId: id,
          reason,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  });
}

function assertConfigured() {
  if (!isConfigured()) {
    const err = new Error(
      'Meta Catalog API is not configured. Set META_ACCESS_TOKEN and META_CATALOG_ID.'
    );
    err.code = 'META_API_NOT_CONFIGURED';
    throw err;
  }
}

async function graphRequest(path, { method = 'GET', body, retry = 0 } = {}) {
  assertConfigured();
  const url = new URL(`${graphBase()}${path}`);
  url.searchParams.set('access_token', env.META_ACCESS_TOKEN);

  const init = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body != null) init.body = JSON.stringify(body);

  const res = await fetch(url.toString(), init);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const message =
      json?.error?.message || json?.message || `Meta Graph API HTTP ${res.status}`;
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && retry < MAX_RETRIES) {
      const delay = 500 * 2 ** retry;
      await new Promise((r) => setTimeout(r, delay));
      return graphRequest(path, { method, body, retry: retry + 1 });
    }
    const err = new Error(message);
    err.code = 'META_API_ERROR';
    err.status = res.status;
    err.details = json?.error || json;
    throw err;
  }

  return json;
}

/** Convert a TSV-style feed row array + columns into a Meta catalog item payload. */
function feedRowToCatalogItem(row, columns) {
  const item = {};
  columns.forEach((col, i) => {
    const val = row[i];
    if (val != null && val !== '') item[col] = val;
  });
  return item;
}

async function loadEligibleProduct(productId) {
  return prisma.product.findUnique({
    where: { id: Number(productId) },
    include: {
      brand: { select: { id: true, name: true } },
      category: { select: { id: true, name: true } },
      subCategory: { select: { id: true, name: true } },
      variants: {
        where: { status: 'active' },
        select: {
          id: true,
          colorName: true,
          size: true,
          sku: true,
          price: true,
          comparePrice: true,
          stock: true,
          images: true,
          status: true,
        },
      },
    },
  });
}

async function resolveCurrency() {
  try {
    const settings = await prisma.setting.findFirst({ select: { currency: true } });
    return currencyCode(settings?.currency);
  } catch {
    return currencyCode(null);
  }
}

async function buildCatalogRequestsForProduct(productId, method = 'UPDATE') {
  const product = await loadEligibleProduct(productId);
  if (!product) return { requests: [], product: null };

  const { META_FEED_COLUMNS } = require('./metaConstants');
  const origin = storeUrl();
  const currency = await resolveCurrency();
  const { rowsForProduct: toRows } = require('./metaFeed.service');
  const rows = toRows(product, currency, origin);

  if (!rows.length || product.status !== 'active' || product.vipEarlyAccess) {
    return {
      requests: [
        {
          method: 'DELETE',
          retailer_id: `p-${product.id}`,
          data: {},
        },
      ],
      product,
      archive: true,
    };
  }

  return {
    requests: rows.map((row) => {
      const data = feedRowToCatalogItem(row, META_FEED_COLUMNS);
      const retailerId = data.id;
      delete data.id;
      return {
        method,
        retailer_id: retailerId,
        data,
      };
    }),
    product,
    archive: false,
  };
}

async function sendBatch(requests) {
  assertConfigured();
  if (!requests.length) return { handles: [] };

  const handles = [];
  for (let i = 0; i < requests.length; i += MAX_BATCH) {
    const chunk = requests.slice(i, i + MAX_BATCH);
    const result = await graphRequest(`/${env.META_CATALOG_ID}/items_batch`, {
      method: 'POST',
      body: {
        item_type: 'PRODUCT_ITEM',
        requests: chunk,
        allow_upsert: true,
      },
    });
    handles.push(result);
  }
  return { handles };
}

async function updateProductMeta(productId, patch) {
  const product = await prisma.product.findUnique({
    where: { id: Number(productId) },
    select: { meta: true, updatedAt: true },
  });
  const prev = product?.meta && typeof product.meta === 'object' ? { ...product.meta } : {};
  await prisma.product.update({
    where: { id: Number(productId) },
    data: {
      meta: { ...prev, ...patch },
      ...(product?.updatedAt ? { updatedAt: product.updatedAt } : {}),
    },
  });
}

async function logSync({ productId, retailerId, action, status, message, details }) {
  try {
    await prisma.metaSyncLog.create({
      data: {
        productId: productId ? Number(productId) : null,
        retailerId: retailerId || null,
        action,
        status,
        message: message || null,
        details: details || undefined,
      },
    });
  } catch (err) {
    logger.warn('Failed to write MetaSyncLog', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Push one product (all variants) to Meta Catalog via Batch API.
 * Returns a structured result; does not pretend success on failure.
 */
async function syncProduct(productId) {
  if (!isConfigured()) {
    return {
      success: false,
      skipped: true,
      reason: 'Meta Catalog API credentials are not configured',
    };
  }

  try {
    const { requests, product, archive } = await buildCatalogRequestsForProduct(productId);
    if (!product) {
      return { success: false, skipped: true, reason: 'Product not found' };
    }

    if (!requests.length) {
      await updateProductMeta(productId, {
        syncStatus: META_SYNC_STATUS.EXCLUDED,
        lastSyncedAt: new Date().toISOString(),
        lastSyncError: null,
      });
      await logSync({
        productId,
        action: 'api_sync',
        status: META_SYNC_STATUS.EXCLUDED,
        message: 'No catalog rows for product',
      });
      return { success: true, excluded: true };
    }

    const result = await sendBatch(requests);
    await updateProductMeta(productId, {
      syncStatus: META_SYNC_STATUS.SYNCED,
      lastSyncedAt: new Date().toISOString(),
      lastSyncError: null,
      metaProductId: String(product.id),
    });
    await logSync({
      productId,
      action: archive ? 'api_delete' : 'api_update',
      status: META_SYNC_STATUS.SYNCED,
      message: archive ? 'Archived / deleted from catalog batch' : 'Batch submitted',
      details: { handleCount: result.handles?.length || 0 },
    });

    return { success: true, handles: result.handles, archive: Boolean(archive) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateProductMeta(productId, {
      syncStatus: META_SYNC_STATUS.FAILED,
      lastSyncError: message,
    }).catch(() => {});
    await logSync({
      productId,
      action: 'api_sync',
      status: META_SYNC_STATUS.FAILED,
      message,
      details: err.details || undefined,
    });
    return { success: false, error: message };
  }
}

/**
 * Sync all active (non-VIP) products. Intended for admin "Sync All" when API is configured.
 */
async function syncAllProducts({ limit = 500 } = {}) {
  if (!isConfigured()) {
    return {
      success: false,
      skipped: true,
      reason: 'Meta Catalog API credentials are not configured',
      synced: 0,
      failed: 0,
    };
  }

  const products = await prisma.product.findMany({
    where: { status: 'active', vipEarlyAccess: false },
    select: { id: true },
    take: Math.min(2000, Math.max(1, Number(limit) || 500)),
    orderBy: { id: 'asc' },
  });

  let synced = 0;
  let failed = 0;
  const errors = [];

  for (const p of products) {
    const result = await syncProduct(p.id);
    if (result.success) synced += 1;
    else {
      failed += 1;
      errors.push({ productId: p.id, error: result.error || result.reason });
    }
  }

  await logSync({
    action: 'api_sync_all',
    status: failed ? META_SYNC_STATUS.FAILED : META_SYNC_STATUS.SYNCED,
    message: `Sync all complete: ${synced} ok, ${failed} failed`,
    details: { synced, failed, total: products.length },
  });

  return {
    success: failed === 0,
    synced,
    failed,
    total: products.length,
    errors: errors.slice(0, 50),
  };
}

async function deleteProductFromCatalog(productId) {
  if (!isConfigured()) {
    return { success: false, skipped: true, reason: 'Meta Catalog API credentials are not configured' };
  }

  const product = await loadEligibleProduct(productId);
  const retailerIds = [];
  if (product?.variants?.length) {
    for (const v of product.variants) {
      retailerIds.push(retailerIdForVariant(v));
    }
  }
  retailerIds.push(`p-${productId}`);

  const requests = [...new Set(retailerIds)].map((retailer_id) => ({
    method: 'DELETE',
    retailer_id,
    data: {},
  }));

  try {
    const result = await sendBatch(requests);
    await updateProductMeta(productId, {
      syncStatus: META_SYNC_STATUS.EXCLUDED,
      lastSyncedAt: new Date().toISOString(),
      lastSyncError: null,
    });
    await logSync({
      productId,
      action: 'api_delete',
      status: META_SYNC_STATUS.SYNCED,
      message: 'Delete batch submitted',
    });
    return { success: true, handles: result.handles };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateProductMeta(productId, {
      syncStatus: META_SYNC_STATUS.FAILED,
      lastSyncError: message,
    }).catch(() => {});
    await logSync({
      productId,
      action: 'api_delete',
      status: META_SYNC_STATUS.FAILED,
      message,
    });
    return { success: false, error: message };
  }
}

module.exports = {
  isConfigured,
  isAutoSyncEnabled,
  scheduleSyncProduct,
  graphRequest,
  syncProduct,
  syncAllProducts,
  deleteProductFromCatalog,
  sendBatch,
};
