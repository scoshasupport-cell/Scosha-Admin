/**
 * Organic Instagram + Facebook Page posts (NOT Shops / Catalog).
 * One post per product: all of that product's pictures go in one carousel / multi-photo post.
 * Queue-based: up to META_ORGANIC_DAILY_LIMIT products per day (default 50).
 * New/updated active products join the queue; a scheduler drains 50/day until done.
 *
 * Token needs: instagram_content_publish, pages_manage_posts, pages_read_engagement
 */
const { prisma } = require('../../config/prisma');
const { env } = require('../../config/env');
const logger = require('../../utils/logger');

const GRAPH = () =>
  `https://graph.facebook.com/${(env.META_GRAPH_API_VERSION || 'v21.0').replace(/^\//, '')}`;

const QUEUE_PENDING = 'pending';
const QUEUE_POSTED = 'posted';
const QUEUE_FAILED = 'failed';
const QUEUE_SKIPPED = 'skipped';
/** Instagram carousel + Facebook multi-photo posts accept at most 10 images. */
const ORGANIC_MAX_IMAGES = 10;
const POST_FORMAT_CAROUSEL = 'carousel';
const POST_FORMAT_SINGLE = 'single';

let batchRunning = false;

function parseMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...raw };
}

function storeOrigin() {
  const raw = (env.STORE_URL || env.STOREFRONT_URL || '').trim();
  return raw.replace(/\/$/, '') || 'https://scosha.shop';
}

function accessToken() {
  return (
    (env.META_ORGANIC_ACCESS_TOKEN || '').trim() ||
    (env.META_PAGE_ACCESS_TOKEN || '').trim() ||
    (env.META_ACCESS_TOKEN || '').trim()
  );
}

function isEnabled() {
  return env.META_ORGANIC_AUTO_POST_ENABLED === true;
}

function isConfigured() {
  return Boolean(
    accessToken() &&
      (env.META_IG_USER_ID || '').trim() &&
      (env.META_PAGE_ID || '').trim()
  );
}

function dailyLimit() {
  const n = Number(env.META_ORGANIC_DAILY_LIMIT);
  if (Number.isFinite(n) && n > 0) return Math.min(100, Math.floor(n));
  return 50;
}

function postGapMs() {
  const n = Number(env.META_ORGANIC_POST_GAP_MS);
  if (Number.isFinite(n) && n >= 0) return Math.min(120_000, Math.floor(n));
  return 45_000;
}

function getConfigSummary() {
  const limit = dailyLimit();
  return {
    enabled: isEnabled(),
    configured: isConfigured(),
    dailyLimit: limit,
    igUserIdConfigured: Boolean((env.META_IG_USER_ID || '').trim()),
    pageIdConfigured: Boolean((env.META_PAGE_ID || '').trim()),
    tokenConfigured: Boolean(accessToken()),
    note: !isEnabled()
      ? 'Organic auto-post is off. Set META_ORGANIC_AUTO_POST_ENABLED=true after tokens are ready.'
      : !isConfigured()
        ? 'Set META_IG_USER_ID, META_PAGE_ID, and META_ORGANIC_ACCESS_TOKEN (Page token).'
        : `Queue mode: up to ${limit} organic posts per day to IG + Facebook Page. Each product is one post with all of its pictures (up to ${ORGANIC_MAX_IMAGES}). New / newly-active products join the queue; routine edits update the catalog only (no re-post spam).`,
  };
}

function imageSrc(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') return entry.trim();
  if (typeof entry === 'object') {
    return (
      entry.secure_url ||
      entry.url ||
      entry.src ||
      entry.image ||
      entry.path ||
      null
    );
  }
  return null;
}

function absoluteHttpsImage(src) {
  if (!src || typeof src !== 'string') return null;
  const s = src.trim();
  if (!s || /placeholder|memory:\/\//i.test(s)) return null;
  if (s.startsWith('//')) return `https:${s}`;
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\//i.test(s) && !env.isProd) return s;
  const origin = storeOrigin();
  if (s.startsWith('/') && origin) return `${origin}${s}`;
  return null;
}

function allPublicImages(product, limit = ORGANIC_MAX_IMAGES) {
  const max = Math.max(1, Math.min(ORGANIC_MAX_IMAGES, Number(limit) || ORGANIC_MAX_IMAGES));
  const seen = new Set();
  const out = [];

  const push = (entry) => {
    if (out.length >= max) return;
    const abs = absoluteHttpsImage(imageSrc(entry));
    if (!abs || seen.has(abs)) return;
    seen.add(abs);
    out.push(abs);
  };

  const list = Array.isArray(product?.images) ? product.images : [];
  for (const entry of list) push(entry);

  const variants = Array.isArray(product?.variants) ? product.variants : [];
  for (const v of variants) {
    const imgs = Array.isArray(v.images) ? v.images : [];
    for (const entry of imgs) push(entry);
  }
  return out;
}

function firstPublicImage(product) {
  return allPublicImages(product, 1)[0] || null;
}

function alreadyPostedAsCarousel(meta) {
  return meta?.organicPostFormat === POST_FORMAT_CAROUSEL;
}

function formatMoney(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  const currency = (env.STORE_CURRENCY || 'USD').trim().toUpperCase() || 'USD';
  if (currency === 'USD') return `$${n.toFixed(2)}`;
  return `${n.toFixed(2)} ${currency}`;
}

function buildCaption(product) {
  const origin = storeOrigin();
  const price = formatMoney(product.basePrice);
  const lines = ['New Drop 🔥', String(product.name || 'Scosha').trim()];
  if (price) lines.push(`Price: ${price}`);
  lines.push(`Shop now: ${origin}/product/${product.slug}`);
  return lines.join('\n');
}

async function graphPost(path, params) {
  const url = new URL(`${GRAPH()}${path.startsWith('/') ? path : `/${path}`}`);
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') continue;
    body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const msg = json?.error?.message || `Meta Graph HTTP ${res.status}`;
    const err = new Error(msg);
    err.code = json?.error?.code;
    err.type = json?.error?.type;
    err.status = res.status;
    throw err;
  }
  return json;
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitForInstagramContainer(creationId, token, attempts = 8) {
  for (let i = 0; i < attempts; i++) {
    await sleep(1500);
    try {
      const statusUrl = new URL(`${GRAPH()}/${creationId}`);
      statusUrl.searchParams.set('fields', 'status_code');
      statusUrl.searchParams.set('access_token', token);
      const statusRes = await fetch(statusUrl.toString());
      const statusJson = await statusRes.json().catch(() => ({}));
      const code = statusJson.status_code;
      if (code === 'FINISHED' || code === 'PUBLISHED') return;
      if (code === 'ERROR') {
        throw new Error(statusJson.status || 'Instagram media container ERROR');
      }
    } catch (err) {
      if (i === attempts - 1) throw err;
    }
  }
}

async function publishInstagramContainer(creationId, token) {
  const igId = (env.META_IG_USER_ID || '').trim();
  const published = await graphPost(`/${igId}/media_publish`, {
    creation_id: creationId,
    access_token: token,
  });
  return { containerId: creationId, mediaId: published.id || null };
}

async function publishInstagramPhoto({ imageUrl, caption, token }) {
  const igId = (env.META_IG_USER_ID || '').trim();
  const container = await graphPost(`/${igId}/media`, {
    image_url: imageUrl,
    caption,
    access_token: token,
  });
  const creationId = container.id;
  if (!creationId) throw new Error('Instagram media container missing id');
  await waitForInstagramContainer(creationId, token);
  return publishInstagramContainer(creationId, token);
}

async function publishInstagramCarousel({ imageUrls, caption, token }) {
  const igId = (env.META_IG_USER_ID || '').trim();
  const childIds = [];

  for (const imageUrl of imageUrls) {
    const child = await graphPost(`/${igId}/media`, {
      image_url: imageUrl,
      is_carousel_item: 'true',
      access_token: token,
    });
    if (!child.id) throw new Error('Instagram carousel item missing id');
    childIds.push(child.id);
  }

  for (const childId of childIds) {
    await waitForInstagramContainer(childId, token, 10);
  }

  const carousel = await graphPost(`/${igId}/media`, {
    media_type: 'CAROUSEL',
    children: childIds.join(','),
    caption,
    access_token: token,
  });
  const creationId = carousel.id;
  if (!creationId) throw new Error('Instagram carousel container missing id');
  await waitForInstagramContainer(creationId, token, 12);
  const published = await publishInstagramContainer(creationId, token);
  return { ...published, imageCount: childIds.length, format: POST_FORMAT_CAROUSEL };
}

async function publishInstagramProduct({ imageUrls, caption, token }) {
  const urls = Array.isArray(imageUrls) ? imageUrls.filter(Boolean).slice(0, ORGANIC_MAX_IMAGES) : [];
  if (!urls.length) throw new Error('No public HTTPS image');
  if (urls.length === 1) {
    const published = await publishInstagramPhoto({ imageUrl: urls[0], caption, token });
    return { ...published, imageCount: 1, format: POST_FORMAT_SINGLE };
  }
  return publishInstagramCarousel({ imageUrls: urls, caption, token });
}

/** Prefer a Page access token for /{page-id}/photos (needs pages_manage_posts). */
async function resolvePageAccessToken(userOrSystemToken) {
  const pageId = (env.META_PAGE_ID || '').trim();
  if (!pageId || !userOrSystemToken) return userOrSystemToken;
  try {
    const url = new URL(`${GRAPH()}/${pageId}`);
    url.searchParams.set('fields', 'access_token');
    url.searchParams.set('access_token', userOrSystemToken);
    const res = await fetch(url.toString());
    const json = await res.json().catch(() => ({}));
    if (json?.access_token) return String(json.access_token);
  } catch {
    /* fall through */
  }
  return userOrSystemToken;
}

async function publishFacebookPagePhoto({ imageUrl, caption, token }) {
  const pageId = (env.META_PAGE_ID || '').trim();
  const pageToken = await resolvePageAccessToken(token);
  const published = await graphPost(`/${pageId}/photos`, {
    url: imageUrl,
    caption,
    published: 'true',
    access_token: pageToken,
  });
  return {
    photoId: published.id || null,
    postId: published.post_id || null,
    imageCount: 1,
    format: POST_FORMAT_SINGLE,
  };
}

async function publishFacebookPageAlbum({ imageUrls, caption, token }) {
  const pageId = (env.META_PAGE_ID || '').trim();
  const pageToken = await resolvePageAccessToken(token);
  const photoIds = [];

  for (const imageUrl of imageUrls) {
    const uploaded = await graphPost(`/${pageId}/photos`, {
      url: imageUrl,
      published: 'false',
      access_token: pageToken,
    });
    if (!uploaded.id) throw new Error('Facebook unpublished photo missing id');
    photoIds.push(uploaded.id);
  }

  const feedParams = {
    message: caption,
    access_token: pageToken,
  };
  photoIds.forEach((photoId, index) => {
    feedParams[`attached_media[${index}]`] = JSON.stringify({ media_fbid: photoId });
  });

  const published = await graphPost(`/${pageId}/feed`, feedParams);
  return {
    photoId: photoIds[0] || null,
    postId: published.id || null,
    photoIds,
    imageCount: photoIds.length,
    format: POST_FORMAT_CAROUSEL,
  };
}

async function publishFacebookProduct({ imageUrls, caption, token }) {
  const urls = Array.isArray(imageUrls) ? imageUrls.filter(Boolean).slice(0, ORGANIC_MAX_IMAGES) : [];
  if (!urls.length) throw new Error('No public HTTPS image');
  if (urls.length === 1) {
    return publishFacebookPagePhoto({ imageUrl: urls[0], caption, token });
  }
  return publishFacebookPageAlbum({ imageUrls: urls, caption, token });
}

async function writeLog(productId, action, status, message, details) {
  try {
    await prisma.metaSyncLog.create({
      data: {
        productId: productId || null,
        action,
        status,
        message: message ? String(message).slice(0, 500) : null,
        details: details || undefined,
      },
    });
  } catch {
    /* non-blocking */
  }
}

function startOfUtcDay(d = new Date()) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

async function countPostedToday() {
  const since = startOfUtcDay();
  return prisma.metaSyncLog.count({
    where: {
      action: 'organic_post',
      status: { in: ['ok', 'partial'] },
      createdAt: { gte: since },
    },
  });
}

/**
 * Mark product for the daily organic post queue (does not publish now).
 * Enqueue only for: create, newly activated (force), or catalog backfill.
 * Routine admin edits of already-posted products do not re-queue (avoids FB/IG spam).
 */
async function enqueueOrganicPost(productId, reason = 'product_changed', opts = {}) {
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return { queued: false, reason: 'invalid_id' };
  const force = Boolean(opts.force);
  const isCreate =
    reason === 'product_created' ||
    reason === 'product_activated' ||
    String(reason) === 'product_status_active';
  const isBackfill = reason === 'catalog_backfill';
  const isCarouselUpgrade = reason === 'carousel_upgrade';
  const allowEnqueue = force || isCreate || isBackfill || isCarouselUpgrade;

  try {
    const product = await prisma.product.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        vipEarlyAccess: true,
        images: true,
        meta: true,
        updatedAt: true,
        variants: {
          where: { status: 'active' },
          select: { images: true },
          take: 5,
        },
      },
    });
    if (!product) return { queued: false, reason: 'not_found' };
    if (product.status !== 'active') return { queued: false, reason: 'not_active' };
    if (product.vipEarlyAccess) return { queued: false, reason: 'vip_early_access' };
    if (!allPublicImages(product).length) return { queued: false, reason: 'no_image' };

    const meta = parseMeta(product.meta);
    if (meta.organicQueueStatus === QUEUE_PENDING) {
      return { queued: true, reason: 'already_pending', productId: id };
    }

    const alreadyPosted =
      meta.organicQueueStatus === QUEUE_POSTED || Boolean(meta.organicPostedAt);

    if (!allowEnqueue) {
      return {
        queued: false,
        reason: alreadyPosted ? 'already_posted' : 'skip_routine_update',
        productId: id,
      };
    }

    // Backfill must not re-queue products that already posted.
    if (isBackfill && alreadyPosted) {
      return { queued: false, reason: 'already_posted', productId: id };
    }

    if (isCarouselUpgrade) {
      if (!alreadyPosted) return { queued: false, reason: 'not_posted', productId: id };
      if (alreadyPostedAsCarousel(meta)) {
        return { queued: false, reason: 'already_carousel', productId: id };
      }
      if (allPublicImages(product).length < 2) {
        return { queued: false, reason: 'single_image', productId: id };
      }
    }

    const next = {
      ...meta,
      organicQueueStatus: QUEUE_PENDING,
      organicQueuedAt: new Date().toISOString(),
      organicQueueReason: reason,
    };
    await prisma.product.update({
      where: { id },
      data: {
        meta: next,
        updatedAt: product.updatedAt,
      },
    });
    await writeLog(id, 'organic_queue', QUEUE_PENDING, reason);
    return { queued: true, productId: id };
  } catch (err) {
    logger.warn('metaOrganic.enqueue failed', {
      productId: id,
      error: err instanceof Error ? err.message : String(err),
    });
    return { queued: false, reason: 'error' };
  }
}

/** Fire-and-forget enqueue from product CRUD. */
function scheduleOrganicPost(productId, reason = 'product_changed', opts = {}) {
  setImmediate(() => {
    enqueueOrganicPost(productId, reason, opts).catch(() => {});
  });
}

/**
 * Backfill: enqueue all active catalog products that were never queued/posted.
 */
async function backfillQueueFromCatalog(limit = 500) {
  const take = Math.min(2000, Math.max(1, Number(limit) || 500));
  const products = await prisma.product.findMany({
    where: { status: 'active', vipEarlyAccess: false },
    select: {
      id: true,
      images: true,
      meta: true,
      variants: {
        where: { status: 'active' },
        select: { images: true },
        take: 5,
      },
    },
    orderBy: { id: 'asc' },
    take,
  });

  let queued = 0;
  let skipped = 0;
  for (const p of products) {
    const meta = parseMeta(p.meta);
    if (meta.organicQueueStatus === QUEUE_PENDING || meta.organicQueueStatus === QUEUE_POSTED) {
      skipped += 1;
      continue;
    }
    if (meta.organicPostedAt && meta.organicQueueStatus !== QUEUE_PENDING) {
      // Already posted historically — leave unless explicitly re-enqueued by update.
      skipped += 1;
      continue;
    }
    if (!allPublicImages(p).length) {
      skipped += 1;
      continue;
    }
    const r = await enqueueOrganicPost(p.id, 'catalog_backfill');
    if (r.queued) queued += 1;
    else skipped += 1;
  }
  return { scanned: products.length, queued, skipped };
}

/**
 * Re-queue products that already posted as a single photo, so the next
 * batch can publish one carousel / multi-photo post with all product pictures.
 */
async function requeueSinglePhotoPostsForCarousel(limit = 800) {
  const take = Math.min(2000, Math.max(1, Number(limit) || 800));
  const products = await prisma.product.findMany({
    where: { status: 'active', vipEarlyAccess: false },
    select: {
      id: true,
      images: true,
      meta: true,
      variants: {
        where: { status: 'active' },
        select: { images: true },
        take: 20,
      },
    },
    orderBy: { id: 'asc' },
    take,
  });

  let queued = 0;
  let skipped = 0;
  for (const p of products) {
    const meta = parseMeta(p.meta);
    const alreadyPosted =
      meta.organicQueueStatus === QUEUE_POSTED || Boolean(meta.organicPostedAt);
    if (!alreadyPosted || meta.organicQueueStatus === QUEUE_PENDING) {
      skipped += 1;
      continue;
    }
    if (alreadyPostedAsCarousel(meta) || allPublicImages(p).length < 2) {
      skipped += 1;
      continue;
    }
    const r = await enqueueOrganicPost(p.id, 'carousel_upgrade', { force: true });
    if (r.queued) queued += 1;
    else skipped += 1;
  }
  return { scanned: products.length, queued, skipped };
}

async function listPendingQueue(limit = 100) {
  const take = Math.min(500, Math.max(1, Number(limit) || 100));
  const recent = await prisma.product.findMany({
    where: { status: 'active', vipEarlyAccess: false },
    select: {
      id: true,
      name: true,
      slug: true,
      meta: true,
      updatedAt: true,
      images: true,
    },
    orderBy: { updatedAt: 'desc' },
    take: 3000,
  });

  const pending = recent
    .filter((p) => parseMeta(p.meta).organicQueueStatus === QUEUE_PENDING)
    .sort((a, b) => {
      const aa = parseMeta(a.meta).organicQueuedAt || '';
      const bb = parseMeta(b.meta).organicQueuedAt || '';
      return String(aa).localeCompare(String(bb));
    });

  return {
    total: pending.length,
    items: pending.slice(0, take).map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      queuedAt: parseMeta(p.meta).organicQueuedAt || null,
      reason: parseMeta(p.meta).organicQueueReason || null,
      hasImage: Boolean(allPublicImages(p).length),
      imageCount: allPublicImages(p).length,
    })),
  };
}

async function getQueueStats() {
  const [postedToday, pending] = await Promise.all([countPostedToday(), listPendingQueue(1)]);
  const limit = dailyLimit();
  return {
    dailyLimit: limit,
    postedToday,
    remainingToday: Math.max(0, limit - postedToday),
    pendingTotal: pending.total,
    batchRunning,
  };
}

/**
 * Publish one product (used by daily batch / manual force).
 */
async function publishProductOrganic(productId, opts = {}) {
  const id = Number(productId);
  const force = Boolean(opts.force);

  if (!Number.isFinite(id) || id <= 0) {
    return { skipped: true, reason: 'invalid_id' };
  }
  if (!isEnabled() && !force) {
    return { skipped: true, reason: 'disabled' };
  }
  if (!isConfigured()) {
    return { skipped: true, reason: 'not_configured' };
  }

  const product = await prisma.product.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      vipEarlyAccess: true,
      basePrice: true,
      images: true,
      meta: true,
      updatedAt: true,
      variants: {
        where: { status: 'active' },
        select: { images: true },
        take: 20,
      },
    },
  });

  if (!product) return { skipped: true, reason: 'not_found' };
  if (product.status !== 'active') return { skipped: true, reason: 'not_active' };
  if (product.vipEarlyAccess) return { skipped: true, reason: 'vip_early_access' };

  const meta = parseMeta(product.meta);
  if (!force && meta.organicQueueStatus !== QUEUE_PENDING && meta.organicPostedAt) {
    return { skipped: true, reason: 'already_posted', at: meta.organicPostedAt };
  }

  const imageUrls = allPublicImages(product);
  if (!imageUrls.length) {
    await prisma.product.update({
      where: { id },
      data: {
        meta: {
          ...meta,
          organicQueueStatus: QUEUE_SKIPPED,
          organicLastError: 'No public HTTPS image',
        },
        updatedAt: product.updatedAt,
      },
    });
    await writeLog(id, 'organic_post', 'skipped', 'No public HTTPS image');
    return { skipped: true, reason: 'no_image' };
  }

  const caption = buildCaption(product);
  const token = accessToken();
  const result = { instagram: null, facebook: null, errors: [], imageCount: imageUrls.length };

  try {
    result.instagram = await publishInstagramProduct({ imageUrls, caption, token });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result.errors.push({ channel: 'instagram', message });
    logger.warn('metaOrganic.instagram failed', { productId: id, error: message });
  }

  try {
    result.facebook = await publishFacebookProduct({ imageUrls, caption, token });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result.errors.push({ channel: 'facebook', message });
    logger.warn('metaOrganic.facebook failed', { productId: id, error: message });
  }

  const anyOk = Boolean(
    result.instagram?.mediaId || result.facebook?.photoId || result.facebook?.postId
  );
  const postedFormat =
    result.instagram?.format === POST_FORMAT_CAROUSEL ||
    result.facebook?.format === POST_FORMAT_CAROUSEL
      ? POST_FORMAT_CAROUSEL
      : POST_FORMAT_SINGLE;
  const postedImageCount = Math.max(
    Number(result.instagram?.imageCount) || 0,
    Number(result.facebook?.imageCount) || 0,
    anyOk ? 1 : 0
  );
  const nextMeta = {
    ...meta,
    organicQueueStatus: anyOk ? QUEUE_POSTED : QUEUE_FAILED,
    organicPostedAt: anyOk ? new Date().toISOString() : meta.organicPostedAt || null,
    organicIgMediaId: result.instagram?.mediaId || meta.organicIgMediaId || null,
    organicFbPhotoId: result.facebook?.photoId || meta.organicFbPhotoId || null,
    organicFbPostId: result.facebook?.postId || meta.organicFbPostId || null,
    organicPostFormat: anyOk ? postedFormat : meta.organicPostFormat || null,
    organicImageCount: anyOk ? postedImageCount : meta.organicImageCount || null,
    organicLastError: result.errors.length
      ? result.errors.map((e) => `${e.channel}: ${e.message}`).join(' | ').slice(0, 500)
      : null,
  };

  await prisma.product.update({
    where: { id },
    data: { meta: nextMeta, updatedAt: product.updatedAt },
  });

  await writeLog(
    id,
    'organic_post',
    anyOk ? (result.errors.length ? 'partial' : 'ok') : 'failed',
    anyOk
      ? `ig=${result.instagram?.mediaId || '-'} fb=${result.facebook?.postId || result.facebook?.photoId || '-'} images=${postedImageCount} format=${postedFormat}`
      : result.errors.map((e) => e.message).join(' | ')
  );

  return { skipped: false, ok: anyOk, ...result };
}

/**
 * Process up to today's remaining quota from the pending queue.
 */
async function processDailyBatch(opts = {}) {
  if (batchRunning) {
    return { skipped: true, reason: 'batch_already_running' };
  }
  if (!isEnabled()) {
    return { skipped: true, reason: 'disabled' };
  }
  if (!isConfigured()) {
    return { skipped: true, reason: 'not_configured' };
  }

  batchRunning = true;
  const limit = dailyLimit();
  const gap = postGapMs();
  const results = {
    dailyLimit: limit,
    postedTodayBefore: 0,
    attempted: 0,
    posted: 0,
    failed: 0,
    skipped: 0,
    remainingAfter: 0,
    productIds: [],
  };

  try {
    // Ensure existing catalog can drain over days without manual enqueue of every SKU.
    if (opts.backfill !== false) {
      await backfillQueueFromCatalog(opts.backfillLimit || 800);
      await requeueSinglePhotoPostsForCarousel(opts.backfillLimit || 800);
    }

    results.postedTodayBefore = await countPostedToday();
    const remaining = Math.max(0, limit - results.postedTodayBefore);
    if (remaining === 0) {
      results.remainingAfter = 0;
      await writeLog(null, 'organic_batch', 'ok', `Daily limit reached (${limit})`);
      return results;
    }

    const queue = await listPendingQueue(remaining);
    const slice = queue.items.slice(0, remaining);

    for (let i = 0; i < slice.length; i++) {
      const item = slice[i];
      results.attempted += 1;
      const out = await publishProductOrganic(item.id, { force: true });
      if (out.skipped) {
        results.skipped += 1;
      } else if (out.ok) {
        results.posted += 1;
        results.productIds.push(item.id);
      } else {
        results.failed += 1;
      }
      if (i < slice.length - 1 && gap > 0) {
        await sleep(gap);
      }
    }

    const postedToday = await countPostedToday();
    results.remainingAfter = Math.max(0, limit - postedToday);
    await writeLog(
      null,
      'organic_batch',
      'ok',
      `attempted=${results.attempted} posted=${results.posted} failed=${results.failed} skipped=${results.skipped}`,
      results
    );
    return results;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('metaOrganic.dailyBatch failed', { error: message });
    await writeLog(null, 'organic_batch', 'failed', message);
    throw err;
  } finally {
    batchRunning = false;
  }
}

module.exports = {
  isEnabled,
  isConfigured,
  getConfigSummary,
  buildCaption,
  firstPublicImage,
  allPublicImages,
  enqueueOrganicPost,
  scheduleOrganicPost,
  backfillQueueFromCatalog,
  requeueSinglePhotoPostsForCarousel,
  listPendingQueue,
  getQueueStats,
  publishProductOrganic,
  processDailyBatch,
  dailyLimit,
  QUEUE_PENDING,
  QUEUE_POSTED,
};
