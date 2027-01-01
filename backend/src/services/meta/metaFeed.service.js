const { prisma } = require('../../config/prisma');
const { env } = require('../../config/env');
const { META_FEED_COLUMNS, META_SYNC_STATUS } = require('./metaConstants');
const logger = require('../../utils/logger');

const FEED_PAGE_SIZE = 100;

function storeUrl() {
  const raw = (env.STORE_URL || env.STOREFRONT_URL || '').trim();
  return raw.replace(/\/$/, '') || 'http://localhost:8080';
}

function currencyCode(settingsCurrency) {
  const fromEnv = (env.STORE_CURRENCY || '').trim();
  if (fromEnv) return fromEnv.toUpperCase();
  if (settingsCurrency) return String(settingsCurrency).trim().toUpperCase();
  return 'USD';
}

function stripHtml(input) {
  return String(input || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Meta TSV: no tabs/newlines inside fields. */
function cell(value) {
  return String(value ?? '')
    .replace(/\t/g, ' ')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function toNumber(value) {
  if (value == null || value === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function formatPrice(amount, currency) {
  return `${Number(amount).toFixed(2)} ${currency}`;
}

/**
 * Resolve a publicly crawlable HTTPS image URL.
 * Rejects placeholders, memory://, and relative paths that cannot be absolutized.
 */
function absoluteImage(src, origin) {
  if (!src || typeof src !== 'string') return null;
  const s = src.trim();
  if (!s) return null;
  if (/placeholder|memory:\/\//i.test(s)) return null;
  if (s.startsWith('//')) return `https:${s}`;
  if (/^https:\/\//i.test(s)) return s;
  // Allow http only in non-production (local media); Meta requires HTTPS in production.
  if (/^http:\/\//i.test(s)) {
    return env.isProd ? null : s;
  }
  if (s.startsWith('/') && origin) return `${origin}${s}`;
  return null;
}

function collectImages(primary = [], secondary = [], origin) {
  const seen = new Set();
  const out = [];
  for (const src of [...(primary || []), ...(secondary || [])]) {
    const abs = absoluteImage(src, origin);
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
  }
  return out;
}

function productTypePath(product) {
  const parts = [];
  if (product.category?.name) parts.push(product.category.name);
  if (product.subCategory?.name) parts.push(product.subCategory.name);
  return parts.join(' > ');
}

function googleProductCategory(product) {
  const specs = product.specs && typeof product.specs === 'object' ? product.specs : null;
  if (specs) {
    const gpc =
      specs.google_product_category ||
      specs.googleProductCategory ||
      specs['Google product category'];
    if (gpc) return String(gpc).trim();
  }
  return productTypePath(product);
}

function retailerIdForVariant(variant) {
  const sku = String(variant.sku || '').trim();
  if (sku) return sku.slice(0, 100);
  return `v-${variant.id}`;
}

function retailerIdForProduct(product) {
  return `p-${product.id}`;
}

function buildTitle(product, variant) {
  const base = String(product.name || '').trim();
  if (!variant) return base;
  const bits = [];
  if (variant.colorName && variant.colorName !== 'Default') bits.push(variant.colorName);
  if (variant.size && variant.size !== 'OS') bits.push(variant.size);
  return bits.length ? `${base} - ${bits.join(' / ')}` : base;
}

function descriptionFor(product) {
  const text =
    stripHtml(product.description) ||
    stripHtml(product.seoDescription) ||
    String(product.name || '');
  return text.slice(0, 5000);
}

function pricesForVariant(variant, product) {
  const sale = toNumber(variant.price ?? product.basePrice);
  const compare = toNumber(variant.comparePrice ?? product.comparePrice);
  if (!(sale > 0)) return null;

  // Meta: price = regular; sale_price = discounted (must be lower).
  if (compare > sale) {
    return { price: compare, salePrice: sale };
  }
  return { price: sale, salePrice: null };
}

function pricesForProduct(product) {
  const sale = toNumber(product.basePrice);
  const compare = toNumber(product.comparePrice);
  if (!(sale > 0)) return null;
  if (compare > sale) {
    return { price: compare, salePrice: sale };
  }
  return { price: sale, salePrice: null };
}

function isProductEligible(product) {
  if (!product || product.status !== 'active') return false;
  if (product.vipEarlyAccess) return false;
  if (!product.slug || !product.name) return false;
  const meta = product.meta && typeof product.meta === 'object' ? product.meta : null;
  if (meta?.syncStatus === META_SYNC_STATUS.EXCLUDED) return false;
  return true;
}

function rowFromValues(values) {
  return META_FEED_COLUMNS.map((col) => cell(values[col] ?? ''));
}

function buildVariantRow(product, variant, currency, origin) {
  if (!variant || variant.status !== 'active') return null;

  const images = collectImages(variant.images, product.images, origin);
  if (!images.length) return null;

  const pricing = pricesForVariant(variant, product);
  if (!pricing) return null;

  const stock = Math.max(0, Math.floor(Number(variant.stock) || 0));
  const brandName = product.brand?.name || 'Scosha';

  return rowFromValues({
    id: retailerIdForVariant(variant),
    title: buildTitle(product, variant),
    description: descriptionFor(product),
    availability: stock > 0 ? 'in stock' : 'out of stock',
    condition: 'new',
    price: formatPrice(pricing.price, currency),
    link: `${origin}/product/${product.slug}`,
    image_link: images[0],
    brand: brandName,
    google_product_category: googleProductCategory(product),
    product_type: productTypePath(product),
    sale_price: pricing.salePrice != null ? formatPrice(pricing.salePrice, currency) : '',
    additional_image_link: images.slice(1, 21).join(','),
    color: variant.colorName && variant.colorName !== 'Default' ? variant.colorName : '',
    size: variant.size || '',
    item_group_id: String(product.id),
    quantity_to_sell_on_facebook: String(stock),
    status: 'active',
  });
}

function buildProductFallbackRow(product, currency, origin) {
  const images = collectImages(product.images, [], origin);
  if (!images.length) return null;

  const pricing = pricesForProduct(product);
  if (!pricing) return null;

  const brandName = product.brand?.name || 'Scosha';
  return rowFromValues({
    id: retailerIdForProduct(product),
    title: buildTitle(product, null),
    description: descriptionFor(product),
    availability: 'out of stock',
    condition: 'new',
    price: formatPrice(pricing.price, currency),
    link: `${origin}/product/${product.slug}`,
    image_link: images[0],
    brand: brandName,
    google_product_category: googleProductCategory(product),
    product_type: productTypePath(product),
    sale_price: pricing.salePrice != null ? formatPrice(pricing.salePrice, currency) : '',
    additional_image_link: images.slice(1, 21).join(','),
    color: '',
    size: '',
    item_group_id: String(product.id),
    quantity_to_sell_on_facebook: '0',
    status: 'active',
  });
}

function rowsForProduct(product, currency, origin) {
  if (!isProductEligible(product)) return [];

  const activeVariants = (product.variants || []).filter((v) => v.status === 'active');
  if (activeVariants.length) {
    return activeVariants
      .map((v) => buildVariantRow(product, v, currency, origin))
      .filter(Boolean);
  }

  const fallback = buildProductFallbackRow(product, currency, origin);
  return fallback ? [fallback] : [];
}

async function resolveCurrency() {
  try {
    const settings = await prisma.setting.findFirst({ select: { currency: true } });
    return currencyCode(settings?.currency);
  } catch {
    return currencyCode(null);
  }
}

async function countEligibleProducts() {
  return prisma.product.count({
    where: {
      status: 'active',
      vipEarlyAccess: false,
    },
  });
}

/**
 * Stream a Meta-compatible TSV feed to an Express response.
 * Uses cursor pagination so large catalogs do not load entirely into memory.
 */
async function streamProductFeed(res) {
  const origin = storeUrl();
  const currency = await resolveCurrency();
  let itemCount = 0;
  let productCount = 0;
  let cursor = undefined;
  let errorMessage = null;

  res.setHeader('Content-Type', 'text/tab-separated-values; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="meta-product-feed.tsv"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  res.write(`${META_FEED_COLUMNS.join('\t')}\n`);

  try {
    for (;;) {
      const batch = await prisma.product.findMany({
        where: {
          status: 'active',
          vipEarlyAccess: false,
        },
        take: FEED_PAGE_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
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

      if (!batch.length) break;

      for (const product of batch) {
        const rows = rowsForProduct(product, currency, origin);
        if (!rows.length) continue;
        productCount += 1;
        for (const row of rows) {
          res.write(`${row.join('\t')}\n`);
          itemCount += 1;
        }
      }

      cursor = batch[batch.length - 1].id;
      if (batch.length < FEED_PAGE_SIZE) break;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Feed generation failed';
    logger.error('Meta product feed generation failed', { error: errorMessage });
    if (!res.headersSent) {
      throw err;
    }
    // Headers already sent — end stream; state update still records the error.
  }

  try {
    await prisma.metaFeedState.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        lastGeneratedAt: new Date(),
        lastItemCount: itemCount,
        lastEligibleProducts: productCount,
        lastError: errorMessage,
      },
      update: {
        lastGeneratedAt: new Date(),
        lastItemCount: itemCount,
        lastEligibleProducts: productCount,
        lastError: errorMessage,
      },
    });
  } catch (stateErr) {
    logger.warn('Failed to persist MetaFeedState', {
      error: stateErr instanceof Error ? stateErr.message : String(stateErr),
    });
  }

  if (!res.writableEnded) {
    res.end();
  }

  logger.info('Meta product feed generated', { itemCount, productCount, errorMessage });
  return { itemCount, productCount, errorMessage };
}

/**
 * Build full feed as a string (admin preview / tests). Prefer streamProductFeed in production.
 */
async function buildProductFeedTsv() {
  const origin = storeUrl();
  const currency = await resolveCurrency();
  const lines = [META_FEED_COLUMNS.join('\t')];
  let itemCount = 0;
  let productCount = 0;
  let cursor = undefined;

  for (;;) {
    const batch = await prisma.product.findMany({
      where: { status: 'active', vipEarlyAccess: false },
      take: FEED_PAGE_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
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

    if (!batch.length) break;

    for (const product of batch) {
      const rows = rowsForProduct(product, currency, origin);
      if (!rows.length) continue;
      productCount += 1;
      for (const row of rows) {
        lines.push(row.join('\t'));
        itemCount += 1;
      }
    }

    cursor = batch[batch.length - 1].id;
    if (batch.length < FEED_PAGE_SIZE) break;
  }

  await prisma.metaFeedState.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      lastGeneratedAt: new Date(),
      lastItemCount: itemCount,
      lastEligibleProducts: productCount,
      lastError: null,
    },
    update: {
      lastGeneratedAt: new Date(),
      lastItemCount: itemCount,
      lastEligibleProducts: productCount,
      lastError: null,
    },
  });

  return {
    tsv: `${lines.join('\n')}\n`,
    itemCount,
    productCount,
    currency,
    origin,
  };
}

/**
 * Public feed base URL for admin display / Meta setup.
 * NEVER append META_CATALOG_FEED_TOKEN — that previously leaked via /admin/meta/status.
 */
function getPublicFeedUrl(req) {
  const path = '/api/v1/meta/product-feed';
  const publicApi = (env.PUBLIC_API_URL || '').replace(/\/$/, '');
  let base;
  if (publicApi && !/localhost|127\.0\.0\.1/i.test(publicApi)) {
    base = publicApi;
  } else if (req) {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const host = req.get('x-forwarded-host') || req.get('host');
    base = host ? `${proto}://${host}` : `http://localhost:${env.PORT || 5000}`;
  } else {
    base = `http://localhost:${env.PORT || 5000}`;
  }
  return `${base.replace(/\/$/, '')}${path}`;
}

module.exports = {
  META_FEED_COLUMNS,
  storeUrl,
  currencyCode,
  absoluteImage,
  rowsForProduct,
  streamProductFeed,
  buildProductFeedTsv,
  getPublicFeedUrl,
  countEligibleProducts,
  isProductEligible,
  retailerIdForVariant,
};
