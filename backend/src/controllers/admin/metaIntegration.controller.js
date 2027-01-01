const { asyncHandler } = require('../../utils/asyncHandler');
const { ApiResponse } = require('../../utils/ApiResponse');
const { ApiError } = require('../../utils/ApiError');
const metaFeedService = require('../../services/meta/metaFeed.service');
const metaSyncService = require('../../services/meta/metaSync.service');
const metaCatalogApi = require('../../services/meta/metaCatalogApi.service');
const metaOrganicPublish = require('../../services/meta/metaOrganicPublish.service');
const { env } = require('../../config/env');

const getStatus = asyncHandler(async (req, res) => {
  const config = metaSyncService.getIntegrationConfigSummary();
  const feedState = await metaSyncService.getFeedState();
  const syncCounts = await metaSyncService.countBySyncStatus();
  const eligibleProducts = await metaFeedService.countEligibleProducts();
  const organic = metaOrganicPublish.getConfigSummary();

  const feedUrl = metaFeedService.getPublicFeedUrl(req);

  return ApiResponse.success(
    res,
    {
      integration: {
        ...config,
        metaCatalogVerified: false,
        note:
          config.catalogConnectionStatus === 'feed_only'
            ? 'Product feed is ready for Commerce Manager scheduled fetch. Set META_CATALOG_ID + META_ACCESS_TOKEN for instant catalog sync on admin saves.'
            : config.catalogConnectionStatus === 'credentials_configured'
              ? config.catalogAutoSyncReady
                ? 'Catalog auto-sync is on: admin product create/update/archive pushes Meta Catalog Batch API immediately. Sync All remains available for full catch-up.'
                : 'Graph API credentials are present but auto-sync is off (META_CATALOG_AUTO_SYNC=false). Use Sync All or enable auto-sync.'
              : 'Configure META_CATALOG_FEED_TOKEN and STOREFRONT_URL / STORE_URL to enable the feed.',
      },
      feed: {
        enabled: config.feedEnabled,
        url: feedUrl,
        // Token is never returned — use X-Catalog-Feed-Token header or configure Meta with the server env secret.
        auth: config.feedTokenConfigured
          ? 'Use header X-Catalog-Feed-Token (or access_token query) with META_CATALOG_FEED_TOKEN from server env. Token is not returned by this API.'
          : 'META_CATALOG_FEED_TOKEN is not configured',
        format: 'TSV',
        lastGeneratedAt: feedState?.lastGeneratedAt || null,
        lastItemCount: feedState?.lastItemCount ?? null,
        lastEligibleProducts: feedState?.lastEligibleProducts ?? null,
        lastError: feedState?.lastError || null,
      },
      products: {
        eligiblePublished: eligibleProducts,
        syncCounts,
      },
      directApi: {
        available: metaCatalogApi.isConfigured(),
        graphApiVersion: env.META_GRAPH_API_VERSION,
      },
      organicAutoPost: {
        ...organic,
        ...(await metaOrganicPublish.getQueueStats().catch(() => ({}))),
      },
    },
    'Meta integration status'
  );
});

const refreshFeed = asyncHandler(async (_req, res) => {
  const result = await metaFeedService.buildProductFeedTsv();
  return ApiResponse.success(
    res,
    {
      itemCount: result.itemCount,
      productCount: result.productCount,
      currency: result.currency,
      generatedAt: new Date().toISOString(),
      note: 'Feed regenerated from the live database. Meta will see these rows on its next scheduled fetch of the feed URL.',
    },
    'Feed refreshed from database'
  );
});

const previewFeed = asyncHandler(async (_req, res) => {
  const result = await metaFeedService.buildProductFeedTsv();
  const previewLines = result.tsv.split('\n').slice(0, 26).join('\n');
  return ApiResponse.success(
    res,
    {
      itemCount: result.itemCount,
      productCount: result.productCount,
      preview: previewLines,
      contentType: 'text/tab-separated-values',
    },
    'Feed preview'
  );
});

const listLogs = asyncHandler(async (req, res) => {
  const data = await metaSyncService.listSyncLogs({
    page: req.query.page,
    limit: req.query.limit,
    status: req.query.status,
  });
  return ApiResponse.success(res, data.items, 'Meta sync logs', 200, {
    page: data.page,
    limit: data.limit,
    total: data.total,
  });
});

const listFailed = asyncHandler(async (req, res) => {
  const data = await metaSyncService.listFailedProducts({
    page: req.query.page,
    limit: req.query.limit,
  });
  return ApiResponse.success(res, data.items, 'Failed Meta sync products', 200, {
    page: data.page,
    limit: data.limit,
    total: data.total,
  });
});

const syncAll = asyncHandler(async (req, res) => {
  if (!metaCatalogApi.isConfigured()) {
    throw ApiError.badRequest(
      'Direct Meta Catalog API sync is not configured. Set META_ACCESS_TOKEN and META_CATALOG_ID, or use the scheduled product feed instead.'
    );
  }
  const result = await metaCatalogApi.syncAllProducts({
    limit: req.body?.limit || 500,
  });
  return ApiResponse.success(
    res,
    result,
    result.success ? 'Sync completed' : 'Sync completed with errors'
  );
});

const syncOne = asyncHandler(async (req, res) => {
  if (!metaCatalogApi.isConfigured()) {
    throw ApiError.badRequest(
      'Direct Meta Catalog API sync is not configured. Set META_ACCESS_TOKEN and META_CATALOG_ID.'
    );
  }
  const result = await metaCatalogApi.syncProduct(req.params.productId);
  if (result.skipped) {
    throw ApiError.badRequest(result.reason || 'Sync skipped');
  }
  if (!result.success) {
    throw ApiError.badRequest(result.error || 'Sync failed');
  }
  return ApiResponse.success(res, result, 'Product sync submitted to Meta');
});

/** Manual organic IG + Facebook Page post for one product (all product pictures). */
const organicPostOne = asyncHandler(async (req, res) => {
  if (!metaOrganicPublish.isConfigured()) {
    throw ApiError.badRequest(
      'Organic auto-post is not configured. Set META_IG_USER_ID, META_PAGE_ID, and a Page access token.'
    );
  }
  const force = req.body?.force === true || req.query.force === '1';
  const result = await metaOrganicPublish.publishProductOrganic(req.params.productId, { force });
  if (result.skipped) {
    throw ApiError.badRequest(`Organic post skipped: ${result.reason || 'unknown'}`);
  }
  if (!result.ok) {
    throw ApiError.badRequest(
      result.errors?.map((e) => `${e.channel}: ${e.message}`).join(' | ') || 'Organic post failed'
    );
  }
  return ApiResponse.success(res, result, 'Organic post published to Instagram / Facebook with product pictures');
});

/** Enqueue one product for the daily organic batch (does not post now). */
const organicEnqueueOne = asyncHandler(async (req, res) => {
  const result = await metaOrganicPublish.enqueueOrganicPost(
    req.params.productId,
    req.body?.reason || 'admin_enqueue'
  );
  if (!result.queued) {
    throw ApiError.badRequest(`Enqueue skipped: ${result.reason || 'unknown'}`);
  }
  return ApiResponse.success(res, result, 'Product queued for organic auto-post');
});

/** Run today's remaining organic batch now (up to daily limit). */
const organicRunBatch = asyncHandler(async (req, res) => {
  if (!metaOrganicPublish.isConfigured()) {
    throw ApiError.badRequest(
      'Organic auto-post is not configured. Set META_IG_USER_ID, META_PAGE_ID, and a Page access token.'
    );
  }
  if (!metaOrganicPublish.isEnabled()) {
    throw ApiError.badRequest('Set META_ORGANIC_AUTO_POST_ENABLED=true to run the batch.');
  }
  const result = await metaOrganicPublish.processDailyBatch({
    backfill: req.body?.backfill !== false,
  });
  return ApiResponse.success(res, result, 'Organic daily batch finished');
});

const organicQueue = asyncHandler(async (req, res) => {
  const [stats, pending] = await Promise.all([
    metaOrganicPublish.getQueueStats(),
    metaOrganicPublish.listPendingQueue(req.query.limit || 50),
  ]);
  return ApiResponse.success(
    res,
    { ...stats, pending: pending.items },
    'Organic post queue'
  );
});

module.exports = {
  getStatus,
  refreshFeed,
  previewFeed,
  listLogs,
  listFailed,
  syncAll,
  syncOne,
  organicPostOne,
  organicEnqueueOne,
  organicRunBatch,
  organicQueue,
};
