const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const ExcelJS = require('exceljs');
const { prisma } = require('../config/prisma');
const { isConfigured: isCloudinaryConfigured } = require('../config/cloudinary');
const productRepository = require('../repositories/product.repository');
const mediaService = require('./media.service');
const { ensureUniqueSlug } = require('./product.service');
const { ApiError } = require('../utils/ApiError');
const { slugify } = require('../utils/slugify');
const { parseId, toNumber } = require('../utils/prismaHelpers');
const logger = require('../utils/logger');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const PRODUCT_JSON_NAMES = new Set(['product.json', 'details.json', 'info.json', 'data.json']);
const PRODUCT_XLSX_SKIP = /master[_\s-]*catalog|products\.xlsx$/i;
const MAX_ZIP_ENTRIES = 5000;
const MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 500 * 1024 * 1024;
const MAX_PRODUCTS_PER_IMPORT = 1000;

function normalizeEntryPath(rawName) {
  const normalized = String(rawName || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized) return null;
  if (normalized.includes('\0')) return null;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..' || p === '')) {
    if (parts.some((p) => p === '..')) return null;
  }
  const cleaned = path.posix.normalize(normalized).replace(/^\.\//, '');
  if (!cleaned || cleaned === '.' || cleaned.startsWith('..')) return null;
  return cleaned;
}

function isIgnoredEntry(entryPath) {
  const parts = entryPath.split('/');
  const base = parts[parts.length - 1];
  if (!base) return true;
  if (parts.includes('__MACOSX')) return true;
  if (base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini') return true;
  if (base.startsWith('._')) return true;
  return false;
}

function isImagePath(filePath) {
  const ext = path.posix.extname(filePath).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

/**
 * Strip a single top-level wrapper folder if every file sits inside it
 * (common when users right-click a folder to zip it).
 */
function stripCommonRoot(entries) {
  if (!entries.length) return entries;
  const firstSegments = new Set();
  for (const e of entries) {
    const idx = e.path.indexOf('/');
    if (idx === -1) return entries;
    firstSegments.add(e.path.slice(0, idx));
    if (firstSegments.size > 1) return entries;
  }
  const [root] = firstSegments;
  const prefix = `${root}/`;
  return entries.map((e) => ({
    ...e,
    path: e.path.startsWith(prefix) ? e.path.slice(prefix.length) : e.path,
  }));
}

function parseBool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y'].includes(v)) return true;
    if (['false', '0', 'no', 'n'].includes(v)) return false;
  }
  return fallback;
}

function parseStringList(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
      } catch {
        // fall through to delimiter split
      }
    }
    return trimmed
      .split(/[,\n|;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseSpecs(value) {
  if (!value) return undefined;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k && v !== undefined && v !== null && String(v).trim() !== '') {
        out[String(k).trim()] = String(v).trim();
      }
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parseSpecs(parsed);
      }
    } catch {
      const out = {};
      for (const pair of trimmed.split(/[;\n|]+/)) {
        const idx = pair.indexOf(':');
        if (idx > 0) {
          const k = pair.slice(0, idx).trim();
          const v = pair.slice(idx + 1).trim();
          if (k && v) out[k] = v;
        }
      }
      return Object.keys(out).length ? out : undefined;
    }
  }
  return undefined;
}

function parseNumber(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  const cleaned = String(value).replace(/[^0-9.-]/g, '');
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]);
    const row = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const val = values[idx] !== undefined ? values[idx].trim() : '';
      if (val !== '') hasValue = true;
      row[h] = val;
    });
    if (hasValue) rows.push(row);
  }
  return rows;
}

function excelCellText(cell) {
  let v = cell?.value;
  if (v && typeof v === 'object') {
    if (v instanceof Date) return v.toISOString();
    v = v.text ?? v.result ?? (Array.isArray(v.richText) ? v.richText.map((t) => t.text).join('') : '');
  }
  return v == null ? '' : String(v).trim();
}

function mapCatalogPlacement(department, leafCategory) {
  const dept = String(department || '')
    .trim()
    .toLowerCase();
  const leaf = String(leafCategory || '').trim();
  const leafKey = leaf.toLowerCase();

  const homeLeaf =
    dept === 'home' ||
    /curtain|cushion|blanket|bedding|mattress|pillow|throw/.test(leafKey);

  if (homeLeaf) {
    let sub = leaf || 'Home Decor';
    if (leafKey.includes('curtain')) sub = 'Curtains';
    else if (leafKey.includes('cushion')) sub = 'Cushion Covers';
    else if (leafKey.includes('blanket') || leafKey.includes('throw')) sub = 'Blankets';
    else if (leafKey.includes('bedding') || leafKey.includes('sheet')) sub = 'Bedding';
    else if (leafKey.includes('mattress')) sub = 'Mattress Toppers';
    return { category: 'Furniture', subCategory: sub };
  }

  if (dept.includes('kid')) return { category: 'Clothes', subCategory: 'clothes-kids' };
  if (dept === 'man' || dept === 'men') return { category: 'Clothes', subCategory: 'clothes-men' };
  if (dept === 'woman' || dept === 'women') return { category: 'Clothes', subCategory: 'clothes-women' };
  if (dept.includes('accessor')) return { category: 'Clothes', subCategory: 'clothes-bags' };
  return { category: 'Clothes', subCategory: leaf || 'clothes-women' };
}

async function parseProductDetailXlsx(buffer, sourceLabel, filename) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('Excel file has no worksheets');
  }

  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    rows.push({
      key: excelCellText(row.getCell(1)),
      value: excelCellText(row.getCell(2)),
    });
  });

  const fields = {};
  const sizeRows = [];
  let inSizes = false;
  for (const row of rows) {
    if (!row.key) continue;
    if (/^available size/i.test(row.key)) {
      inSizes = true;
      continue;
    }
    if (inSizes) {
      sizeRows.push({ size: row.key, qty: row.value });
      continue;
    }
    fields[row.key.toLowerCase()] = row.value;
  }

  let usd = null;
  for (let i = 0; i < rows.length; i += 1) {
    if (!/^usd$/i.test(rows[i].key)) continue;
    const direct = parseNumber(rows[i].value, null);
    if (direct != null && !/^l\.?l\.?$/i.test(rows[i].value)) {
      usd = direct;
    } else if (rows[i + 1]) {
      usd = parseNumber(rows[i + 1].key, null);
    }
    break;
  }
  if (usd == null) {
    const fromName = String(filename || '').match(/\$([0-9]+(?:\.[0-9]+)?)/);
    if (fromName) usd = Number(fromName[1]);
  }

  const name = fields['product name'] || fields.name || fields.title || '';
  const department = fields.department || '';
  const leafCategory = fields.category || '';
  const placement = mapCatalogPlacement(department, leafCategory);
  const color = fields.color || '';
  const material = fields.material || '';
  const packSize = fields['pack size'] || '';
  const totalQty = Math.max(0, Math.trunc(parseNumber(fields['total quantity'], 0) || 0));
  const code = fields.code || fields['box number'] || '';
  const primaryPhoto = fields['primary photo file'] || '';

  const usableSizes = sizeRows.filter((s) => s.size);
  let variants = [];
  if (usableSizes.length) {
    const anyQty = usableSizes.some((s) => parseNumber(s.qty, null) != null);
    variants = usableSizes.map((s, idx) => {
      let stock = Math.max(0, Math.trunc(parseNumber(s.qty, 0) || 0));
      if (!anyQty) stock = idx === 0 ? Math.max(totalQty, 0) : 0;
      return {
        colorName: color || 'Default',
        colorHex: null,
        size: s.size,
        sku: code ? `SCO-${code}-${slugify(s.size).toUpperCase()}` : null,
        price: usd,
        comparePrice: null,
        stock,
        weight: null,
        status: 'active',
        images: [],
      };
    });
  } else {
    variants = [
      {
        colorName: color || 'Default',
        colorHex: null,
        size: 'One Size',
        sku: code ? `SCO-${code}` : null,
        price: usd,
        comparePrice: null,
        stock: totalQty,
        weight: null,
        status: 'active',
        images: [],
      },
    ];
  }

  const details = [];
  if (material) details.push(`Material: ${material}`);
  if (packSize) details.push(`Pack size: ${packSize}`);
  if (color) details.push(`Color: ${color}`);
  if (usableSizes.length) {
    details.push(`Sizes: ${usableSizes.map((s) => s.size).join(', ')}`);
  }

  const descriptionParts = [name];
  if (color) descriptionParts.push(`Color: ${color}.`);
  if (material) descriptionParts.push(`Material: ${material}.`);

  return normalizeRawProduct(
    {
      name,
      brand: fields.brand || 'Scosha',
      category: placement.category,
      subCategory: placement.subCategory,
      basePrice: usd,
      description: descriptionParts.filter(Boolean).join(' '),
      details,
      specs: {
        ...(department ? { Department: department } : {}),
        ...(leafCategory ? { Type: leafCategory } : {}),
        ...(color ? { Color: color } : {}),
        ...(material ? { Material: material } : {}),
        ...(packSize ? { 'Pack size': packSize } : {}),
        ...(code ? { Code: String(code) } : {}),
      },
      tags: [department, leafCategory, fields.brand].filter(Boolean),
      status: 'active',
      newArrival: true,
      images: primaryPhoto ? [primaryPhoto] : [],
      variants,
    },
    sourceLabel,
    name
  );
}

async function parseXlsxBuffer(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const headers = [];
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const vals = row.values;
    if (rowNumber === 1) {
      for (let i = 1; i < vals.length; i += 1) {
        headers[i] = String(vals[i] ?? '').trim();
      }
      return;
    }
    const obj = {};
    let hasValue = false;
    for (let i = 1; i < headers.length; i += 1) {
      const h = headers[i];
      if (!h) continue;
      let cell = vals[i];
      if (cell && typeof cell === 'object') {
        cell = cell.text ?? cell.result ?? cell.richText?.map((t) => t.text).join('') ?? '';
      }
      const str = cell !== undefined && cell !== null ? String(cell).trim() : '';
      if (str !== '') hasValue = true;
      obj[h] = str;
    }
    if (hasValue) rows.push(obj);
  });
  return rows;
}

function getField(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  const lowerMap = {};
  for (const [k, v] of Object.entries(obj)) {
    lowerMap[k.trim().toLowerCase().replace(/[\s_-]+/g, '')] = v;
  }
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== '') return obj[key];
    const norm = key.toLowerCase().replace(/[\s_-]+/g, '');
    if (lowerMap[norm] !== undefined && lowerMap[norm] !== '') return lowerMap[norm];
  }
  return undefined;
}

function normalizeRawProduct(raw, sourceLabel, fallbackName) {
  const name = String(getField(raw, 'name', 'title', 'productName', 'product_name') || fallbackName || '').trim();
  const slugRaw = getField(raw, 'slug');
  const description = getField(raw, 'description', 'desc', 'body', 'detailsText');
  const detailsRaw = getField(raw, 'details', 'features', 'bulletPoints', 'bullets');
  const specsRaw = getField(raw, 'specs', 'specifications', 'attributes');
  const brand = getField(raw, 'brand', 'brandName', 'brandSlug', 'brandId');
  const category = getField(raw, 'category', 'categoryName', 'categorySlug', 'categoryId');
  const subCategory = getField(raw, 'subCategory', 'subcategory', 'subCategoryName', 'subCategorySlug', 'subCategoryId');
  const collections = getField(raw, 'collections', 'collection', 'collectionSlugs', 'collectionIds');
  const basePrice = parseNumber(getField(raw, 'basePrice', 'price', 'sellingPrice', 'mrp'), null);
  const comparePrice = parseNumber(getField(raw, 'comparePrice', 'compareAtPrice', 'originalPrice', 'oldPrice'), null);
  const costPrice = parseNumber(getField(raw, 'costPrice', 'cost'), null);
  const weight = parseNumber(getField(raw, 'weight'), 0);
  const badge = getField(raw, 'badge');
  const statusRaw = String(getField(raw, 'status') || '').trim().toLowerCase();
  const status = ['draft', 'active', 'archived'].includes(statusRaw) ? statusRaw : undefined;
  const tags = parseStringList(getField(raw, 'tags', 'tag'));
  const imageRefs = parseStringList(getField(raw, 'images', 'image', 'imageUrls', 'photos'));
  const folderRef = getField(raw, 'folder', 'directory', 'dir');

  const seoRaw = getField(raw, 'seo');
  const seoTitle = (seoRaw && typeof seoRaw === 'object' ? seoRaw.title : undefined) ?? getField(raw, 'seoTitle', 'metaTitle');
  const seoDescription =
    (seoRaw && typeof seoRaw === 'object' ? seoRaw.description : undefined) ??
    getField(raw, 'seoDescription', 'metaDescription');
  const seoKeywordsRaw =
    (seoRaw && typeof seoRaw === 'object' ? seoRaw.keywords : undefined) ??
    getField(raw, 'seoKeywords', 'metaKeywords');

  // Variants: either explicit array in JSON or flat columns (sizes, color, colorHex, stock, sku) in CSV/XLSX
  let variants = [];
  const rawVariants = getField(raw, 'variants');
  if (Array.isArray(rawVariants)) {
    variants = rawVariants
      .filter((v) => v && typeof v === 'object')
      .map((v) => ({
        colorName: String(getField(v, 'colorName', 'color') || 'Default').trim(),
        colorHex: getField(v, 'colorHex', 'hex') ? String(getField(v, 'colorHex', 'hex')).trim() : null,
        size: String(getField(v, 'size') || 'Standard').trim(),
        sku: getField(v, 'sku') ? String(getField(v, 'sku')).trim() : null,
        price: parseNumber(getField(v, 'price'), basePrice),
        comparePrice: parseNumber(getField(v, 'comparePrice', 'compareAtPrice'), comparePrice),
        stock: Math.max(0, Math.trunc(parseNumber(getField(v, 'stock', 'qty', 'quantity'), 0) || 0)),
        weight: parseNumber(getField(v, 'weight'), null),
        status: ['active', 'inactive'].includes(String(getField(v, 'status') || '').toLowerCase())
          ? String(getField(v, 'status')).toLowerCase()
          : 'active',
        images: parseStringList(getField(v, 'images', 'image')),
      }));
  } else if (typeof rawVariants === 'string' && rawVariants.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawVariants);
      if (Array.isArray(parsed)) {
        return normalizeRawProduct({ ...raw, variants: parsed }, sourceLabel, fallbackName);
      }
    } catch {
      // ignore invalid JSON string
    }
  } else {
    const sizes = parseStringList(getField(raw, 'sizes', 'size'));
    const colorName = String(getField(raw, 'color', 'colorName', 'colour') || '').trim();
    const colorHex = getField(raw, 'colorHex', 'hex') ? String(getField(raw, 'colorHex', 'hex')).trim() : null;
    const stock = parseNumber(getField(raw, 'stock', 'qty', 'quantity'), null);
    const sku = getField(raw, 'sku') ? String(getField(raw, 'sku')).trim() : null;
    if (sizes.length || colorName || stock !== null || sku) {
      const sizeList = sizes.length ? sizes : ['Standard'];
      variants = sizeList.map((sz, idx) => ({
        colorName: colorName || 'Default',
        colorHex,
        size: sz,
        sku: sku ? (sizeList.length > 1 ? `${sku}-${slugify(sz).toUpperCase()}` : sku) : null,
        price: basePrice,
        comparePrice,
        stock: Math.max(0, Math.trunc(stock ?? 0)),
        weight: null,
        status: 'active',
        images: [],
        _idx: idx,
      }));
    }
  }

  return {
    sourceLabel,
    folderRef: folderRef ? String(folderRef).trim() : null,
    name,
    slug: slugRaw ? String(slugRaw).trim() : null,
    description: description !== undefined && description !== null ? String(description).trim() : undefined,
    details: detailsRaw !== undefined ? parseStringList(detailsRaw) : undefined,
    specs: parseSpecs(specsRaw),
    brand: brand !== undefined && brand !== null ? String(brand).trim() : null,
    category: category !== undefined && category !== null ? String(category).trim() : null,
    subCategory: subCategory !== undefined && subCategory !== null ? String(subCategory).trim() : null,
    collections: parseStringList(collections),
    basePrice,
    comparePrice,
    costPrice,
    weight: weight ?? 0,
    badge: badge !== undefined && badge !== null && String(badge).trim() !== '' ? String(badge).trim() : null,
    status,
    featured: getField(raw, 'featured') !== undefined ? parseBool(getField(raw, 'featured')) : false,
    trending: getField(raw, 'trending') !== undefined ? parseBool(getField(raw, 'trending')) : false,
    newArrival: getField(raw, 'newArrival', 'new_arrival') !== undefined ? parseBool(getField(raw, 'newArrival', 'new_arrival')) : false,
    bestSeller: getField(raw, 'bestSeller', 'best_seller') !== undefined ? parseBool(getField(raw, 'bestSeller', 'best_seller')) : false,
    vipEarlyAccess:
      getField(raw, 'vipEarlyAccess', 'vip_early_access') !== undefined
        ? parseBool(getField(raw, 'vipEarlyAccess', 'vip_early_access'))
        : false,
    tags,
    imageRefs,
    seoTitle: seoTitle ? String(seoTitle).trim() : undefined,
    seoDescription: seoDescription ? String(seoDescription).trim() : undefined,
    seoKeywords: seoKeywordsRaw !== undefined ? parseStringList(seoKeywordsRaw) : undefined,
    variants,
  };
}

function readZipEntries(zipFilePath) {
  const zip = new AdmZip(zipFilePath);
  const rawEntries = zip.getEntries();

  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    throw ApiError.badRequest(`ZIP contains too many entries (${rawEntries.length}). Maximum is ${MAX_ZIP_ENTRIES}.`);
  }

  let totalUncompressed = 0;
  const files = [];
  for (const entry of rawEntries) {
    if (entry.isDirectory) continue;
    const normalized = normalizeEntryPath(entry.entryName);
    if (!normalized || isIgnoredEntry(normalized)) continue;
    const size = entry.header?.size || 0;
    totalUncompressed += size;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw ApiError.badRequest('ZIP uncompressed size exceeds the 500 MB safety limit.');
    }
    files.push({ path: normalized, entry, size });
  }

  return stripCommonRoot(files);
}

/**
 * Detect and parse product items + their matched image entries from a ZIP file.
 * Supports:
 * 1) Root manifest: products.json | products.csv | products.xlsx
 * 2) Folder-per-product: <folder>/product.json (or details.json, info.json, data.json) + images
 */
async function extractItemsFromZip(zipFilePath) {
  const files = readZipEntries(zipFilePath);
  if (!files.length) {
    throw ApiError.badRequest('The ZIP file is empty or contains only ignored system files.');
  }

  const fileByLowerPath = new Map();
  const imagesByLowerBase = new Map();
  const filesByDir = new Map();

  for (const f of files) {
    const lower = f.path.toLowerCase();
    fileByLowerPath.set(lower, f);
    const dir = path.posix.dirname(f.path);
    const normDir = dir === '.' ? '' : dir;
    if (!filesByDir.has(normDir)) filesByDir.set(normDir, []);
    filesByDir.get(normDir).push(f);

    if (isImagePath(f.path)) {
      const base = path.posix.basename(f.path).toLowerCase();
      if (!imagesByLowerBase.has(base)) imagesByLowerBase.set(base, []);
      imagesByLowerBase.get(base).push(f);
    }
  }

  const items = [];
  let layout = 'folders';

  // Strategy 1: Root manifest (products.json / products.csv / products.xlsx)
  const rootFiles = filesByDir.get('') || [];
  const manifestFile = rootFiles.find((f) => {
    const base = path.posix.basename(f.path).toLowerCase();
    return ['products.json', 'products.csv', 'products.xlsx'].includes(base);
  });

  if (manifestFile) {
    const base = path.posix.basename(manifestFile.path).toLowerCase();
    layout = `manifest:${path.posix.extname(base).slice(1)}`;
    const buffer = manifestFile.entry.getData();
    let rows = [];
    if (base.endsWith('.json')) {
      const parsed = JSON.parse(buffer.toString('utf8'));
      rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.products) ? parsed.products : [parsed];
    } else if (base.endsWith('.csv')) {
      rows = parseCsvText(buffer.toString('utf8'));
    } else if (base.endsWith('.xlsx')) {
      rows = await parseXlsxBuffer(buffer);
    }

    for (let i = 0; i < rows.length; i += 1) {
      const product = normalizeRawProduct(rows[i], `row ${i + 1}`, null);
      const { imageEntries, externalImageUrls } = resolveImagesForManifestRow(
        product,
        fileByLowerPath,
        imagesByLowerBase,
        filesByDir
      );
      items.push({ product, imageEntries, externalImageUrls });
    }
  } else {
    // Strategy 2: Folder-per-product
    const jsonFiles = files.filter((f) => PRODUCT_JSON_NAMES.has(path.posix.basename(f.path).toLowerCase()));
    const xlsxDetailFiles = files.filter((f) => {
      const base = path.posix.basename(f.path);
      if (!base.toLowerCase().endsWith('.xlsx')) return false;
      if (PRODUCT_XLSX_SKIP.test(base)) return false;
      // Allow both folder sheets (1/$45.xlsx) and a single-product ZIP
      // whose sheet sits at the root after the wrapper folder is stripped.
      return true;
    });

    if (!jsonFiles.length && !xlsxDetailFiles.length) {
      throw ApiError.badRequest(
        'No product definitions found in ZIP. Include a folder per product with product.json or a details .xlsx (plus images), or a root products.csv / products.xlsx / products.json file. Download the sample template to see the exact format.'
      );
    }

    if (!jsonFiles.length && xlsxDetailFiles.length) {
      layout = 'folders:xlsx';
      xlsxDetailFiles.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
      for (const xf of xlsxDetailFiles) {
        const rawDir = path.posix.dirname(xf.path);
        const dir = rawDir === '.' ? '' : rawDir;
        const folderName = dir ? path.posix.basename(dir) : '';
        try {
          const product = await parseProductDetailXlsx(
            xf.entry.getData(),
            xf.path,
            path.posix.basename(xf.path)
          );
          const folderImages = collectImagesInFolder(dir, filesByDir);
          // Prefer declared primary photo first, then remaining folder images.
          if (product.imageRefs.length) {
            const primary = product.imageRefs[0];
            folderImages.sort((a, b) => {
              const ap = path.posix.basename(a.path).toLowerCase() === primary.toLowerCase() ? 0 : 1;
              const bp = path.posix.basename(b.path).toLowerCase() === primary.toLowerCase() ? 0 : 1;
              return ap - bp || a.path.localeCompare(b.path);
            });
          }
          const imageProduct = { ...product, imageRefs: [] };
          const { imageEntries, externalImageUrls } = resolveImagesForFolderProduct(
            imageProduct,
            dir,
            folderImages,
            fileByLowerPath
          );
          items.push({ product, imageEntries, externalImageUrls });
        } catch (err) {
          items.push({
            product: {
              sourceLabel: xf.path,
              name: folderName || xf.path,
              _parseError: `Invalid product Excel: ${err.message}`,
            },
            imageEntries: [],
            externalImageUrls: [],
          });
        }
      }
    } else {
    jsonFiles.sort((a, b) => a.path.localeCompare(b.path));

    for (const jf of jsonFiles) {
      const dir = path.posix.dirname(jf.path);
      const folderName = dir === '.' ? '' : path.posix.basename(dir);
      const fallbackName = folderName ? folderName.replace(/[-_]+/g, ' ').trim() : '';
      let raw;
      try {
        raw = JSON.parse(jf.entry.getData().toString('utf8'));
      } catch (err) {
        items.push({
          product: { sourceLabel: jf.path, name: fallbackName || jf.path, _parseError: `Invalid JSON: ${err.message}` },
          imageEntries: [],
          externalImageUrls: [],
        });
        continue;
      }

      const product = normalizeRawProduct(raw, jf.path, fallbackName);
      const normDir = dir === '.' ? '' : dir;
      const folderImages = collectImagesInFolder(normDir, filesByDir);
      const { imageEntries, externalImageUrls } = resolveImagesForFolderProduct(
        product,
        normDir,
        folderImages,
        fileByLowerPath
      );
      items.push({ product, imageEntries, externalImageUrls });
    }
    }
  }

  if (items.length > MAX_PRODUCTS_PER_IMPORT) {
    throw ApiError.badRequest(
      `ZIP contains ${items.length} products. Maximum allowed per import is ${MAX_PRODUCTS_PER_IMPORT}.`
    );
  }

  return { layout, items };
}

function collectImagesInFolder(normDir, filesByDir) {
  const direct = (filesByDir.get(normDir) || []).filter((f) => isImagePath(f.path));
  const subKey = normDir ? `${normDir}/images` : 'images';
  const sub = (filesByDir.get(subKey) || []).filter((f) => isImagePath(f.path));
  return [...direct, ...sub].sort((a, b) => a.path.localeCompare(b.path));
}

function resolveImagesForFolderProduct(product, normDir, folderImages, fileByLowerPath) {
  const imageEntries = [];
  const externalImageUrls = [];
  const seenPaths = new Set();

  if (product.imageRefs.length) {
    for (const ref of product.imageRefs) {
      if (/^https?:\/\//i.test(ref)) {
        externalImageUrls.push(ref);
        continue;
      }
      const cleanRef = ref.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
      const candidates = [
        normDir ? `${normDir}/${cleanRef}` : cleanRef,
        normDir ? `${normDir}/images/${cleanRef}` : `images/${cleanRef}`,
        cleanRef,
      ];
      let matched = null;
      for (const c of candidates) {
        matched = fileByLowerPath.get(c.toLowerCase());
        if (matched && isImagePath(matched.path)) break;
        matched = null;
      }
      if (matched && !seenPaths.has(matched.path)) {
        seenPaths.add(matched.path);
        imageEntries.push(matched);
      }
    }
  } else {
    for (const img of folderImages) {
      if (!seenPaths.has(img.path)) {
        seenPaths.add(img.path);
        imageEntries.push(img);
      }
    }
  }

  return { imageEntries, externalImageUrls };
}

function resolveImagesForManifestRow(product, fileByLowerPath, imagesByLowerBase, filesByDir) {
  const imageEntries = [];
  const externalImageUrls = [];
  const seenPaths = new Set();

  if (product.imageRefs.length) {
    for (const ref of product.imageRefs) {
      if (/^https?:\/\//i.test(ref)) {
        externalImageUrls.push(ref);
        continue;
      }
      const cleanRef = ref.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
      let matched = fileByLowerPath.get(cleanRef);
      if (!matched) matched = fileByLowerPath.get(`images/${cleanRef}`);
      if (!matched && product.folderRef) {
        matched = fileByLowerPath.get(`${product.folderRef.toLowerCase()}/${cleanRef}`);
      }
      if (!matched) {
        const baseMatches = imagesByLowerBase.get(path.posix.basename(cleanRef));
        if (baseMatches && baseMatches.length === 1) matched = baseMatches[0];
      }
      if (matched && isImagePath(matched.path) && !seenPaths.has(matched.path)) {
        seenPaths.add(matched.path);
        imageEntries.push(matched);
      }
    }
  } else if (product.folderRef) {
    const folderImgs = collectImagesInFolder(product.folderRef.replace(/\/+$/, ''), filesByDir);
    for (const img of folderImgs) {
      if (!seenPaths.has(img.path)) {
        seenPaths.add(img.path);
        imageEntries.push(img);
      }
    }
  }

  return { imageEntries, externalImageUrls };
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

async function uploadImageEntries(imageEntries) {
  if (!imageEntries.length) return [];
  const uploadedUrls = [];
  for (const imgEntry of imageEntries) {
    if (imgEntry.size > MAX_SINGLE_IMAGE_BYTES) {
      throw new Error(`Image ${path.posix.basename(imgEntry.path)} exceeds 10 MB limit`);
    }
    const buffer = imgEntry.entry.getData();
    const ext = path.posix.extname(imgEntry.path).toLowerCase();
    const mimetype = MIME_BY_EXT[ext] || 'image/jpeg';
    const resolved = await mediaService.resolveUpload(
      {
        buffer,
        originalname: path.posix.basename(imgEntry.path),
        mimetype,
        size: buffer.length,
      },
      'products'
    );
    if (resolved?.url) {
      uploadedUrls.push(resolved.url);
    }
  }
  return uploadedUrls;
}

async function upsertTaxonomyBySlug({ find, upsert }) {
  try {
    return await upsert();
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    const existing = await find();
    if (existing) return existing;
    throw error;
  }
}

function createCatalogCache() {
  return {
    brands: null,
    categories: null,
    collections: null,
    async ensureLoaded() {
      if (this.brands) return;
      const [brands, categories, collections] = await Promise.all([
        prisma.brand.findMany({ select: { id: true, name: true, slug: true } }),
        prisma.category.findMany({ select: { id: true, name: true, slug: true, parentId: true } }),
        prisma.collection.findMany({ select: { id: true, title: true, slug: true } }),
      ]);
      this.brands = brands;
      this.categories = categories;
      this.collections = collections;
    },
    matchByIdNameSlug(list, ref, nameField = 'name') {
      if (!ref) return null;
      const asId = parseId(ref);
      if (asId) {
        const hit = list.find((item) => item.id === asId);
        if (hit) return hit;
      }
      const norm = String(ref).trim().toLowerCase();
      const refSlug = slugify(norm);
      return (
        list.find((item) => item.slug.toLowerCase() === norm || item.slug.toLowerCase() === refSlug) ||
        list.find((item) => String(item[nameField] || '').trim().toLowerCase() === norm) ||
        null
      );
    },
    async resolveBrand(ref, { defaultBrandId, autoCreate, dryRun }) {
      await this.ensureLoaded();
      if (!ref) {
        return defaultBrandId ? this.brands.find((b) => b.id === defaultBrandId) || { id: defaultBrandId } : null;
      }
      const existing = this.matchByIdNameSlug(this.brands, ref, 'name');
      if (existing) return existing;
      if (!autoCreate) return null;
      const slug = slugify(ref) || `brand-${Date.now()}`;
      if (dryRun) {
        const fake = { id: null, name: ref, slug, _willCreate: true };
        this.brands.push(fake);
        return fake;
      }
      const created = await upsertTaxonomyBySlug({
        find: () => prisma.brand.findUnique({
          where: { slug },
          select: { id: true, name: true, slug: true },
        }),
        upsert: () => prisma.brand.upsert({
          where: { slug },
          update: {},
          create: { name: ref, slug, status: 'active' },
          select: { id: true, name: true, slug: true },
        }),
      });
      this.brands.push(created);
      return created;
    },
    async resolveCategory(ref, { defaultCategoryId, parentId = null, autoCreate, dryRun }) {
      await this.ensureLoaded();
      if (!ref) {
        return defaultCategoryId && !parentId
          ? this.categories.find((c) => c.id === defaultCategoryId) || { id: defaultCategoryId }
          : null;
      }
      const existing = this.matchByIdNameSlug(this.categories, ref, 'name');
      if (existing) return existing;
      if (!autoCreate) return null;
      const slug = slugify(ref) || `category-${Date.now()}`;
      if (dryRun) {
        const fake = { id: null, name: ref, slug, parentId, _willCreate: true };
        this.categories.push(fake);
        return fake;
      }
      const created = await upsertTaxonomyBySlug({
        find: () => prisma.category.findUnique({
          where: { slug },
          select: { id: true, name: true, slug: true, parentId: true },
        }),
        upsert: () => prisma.category.upsert({
          where: { slug },
          update: {},
          create: { name: ref, slug, parentId, status: 'active' },
          select: { id: true, name: true, slug: true, parentId: true },
        }),
      });
      this.categories.push(created);
      return created;
    },
    async resolveCollections(refs, { autoCreate, dryRun }) {
      if (!refs || !refs.length) return [];
      await this.ensureLoaded();
      const ids = [];
      for (const ref of refs) {
        const existing = this.matchByIdNameSlug(this.collections, ref, 'title');
        if (existing) {
          if (existing.id) ids.push(existing.id);
          continue;
        }
        if (!autoCreate) continue;
        const slug = slugify(ref);
        if (!slug) continue;
        if (dryRun) {
          this.collections.push({ id: null, title: ref, slug, _willCreate: true });
          continue;
        }
        const created = await upsertTaxonomyBySlug({
          find: () => prisma.collection.findUnique({
            where: { slug },
            select: { id: true, title: true, slug: true },
          }),
          upsert: () => prisma.collection.upsert({
            where: { slug },
            update: {},
            create: { title: ref, slug, status: 'active' },
            select: { id: true, title: true, slug: true },
          }),
        });
        this.collections.push(created);
        ids.push(created.id);
      }
      return ids;
    },
  };
}

function makeFallbackSku(productSlug, variant, idx) {
  const p = String(productSlug || 'prod')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 10);
  const c = String(variant.colorName || 'DEF')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  const s = String(variant.size || 'STD')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 6);
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `SCO-${p}-${c}-${s}-${idx + 1}${rand}`;
}

async function upsertVariants(productId, productSlug, basePrice, variants, { replaceExisting = false } = {}) {
  if (!variants || !variants.length) return 0;
  let count = 0;
  for (let i = 0; i < variants.length; i += 1) {
    const v = variants[i];
    const desiredSku = v.sku || makeFallbackSku(productSlug, v, i);
    const price = toNumber(v.price ?? basePrice, toNumber(basePrice, 0));
    const comparePrice = v.comparePrice != null ? toNumber(v.comparePrice) : null;

    const existing = await prisma.productVariant.findUnique({ where: { sku: desiredSku } });
    if (existing) {
      if (existing.productId === productId && replaceExisting) {
        await prisma.productVariant.update({
          where: { id: existing.id },
          data: {
            colorName: v.colorName || existing.colorName,
            colorHex: v.colorHex ?? existing.colorHex,
            size: v.size || existing.size,
            price,
            comparePrice,
            stock: v.stock ?? existing.stock,
            status: v.status || existing.status,
          },
        });
        count += 1;
      } else if (existing.productId !== productId) {
        const uniqueSku = `${desiredSku}-${productId}-${i + 1}`;
        await prisma.productVariant.create({
          data: {
            productId,
            colorName: v.colorName || 'Default',
            colorHex: v.colorHex || null,
            size: v.size || 'Standard',
            sku: uniqueSku,
            price,
            comparePrice,
            stock: v.stock ?? 0,
            weight: v.weight ?? null,
            images: v.images?.length ? v.images : [],
            status: v.status || 'active',
          },
        });
        count += 1;
      }
      continue;
    }

    await prisma.productVariant.create({
      data: {
        productId,
        colorName: v.colorName || 'Default',
        colorHex: v.colorHex || null,
        size: v.size || 'Standard',
        sku: desiredSku,
        price,
        comparePrice,
        stock: v.stock ?? 0,
        weight: v.weight ?? null,
        images: v.images?.length ? v.images : [],
        status: v.status || 'active',
      },
    });
    count += 1;
  }
  return count;
}

async function importProductsFromZip(zipFilePath, options = {}) {
  const {
    defaultBrandId = null,
    defaultCategoryId = null,
    defaultStatus = 'active',
    duplicateMode = 'skip', // skip | update | create_new
    autoCreateTaxonomy = true,
    dryRun = false,
  } = options;

  const parsedDefaultBrandId = parseId(defaultBrandId);
  const parsedDefaultCategoryId = parseId(defaultCategoryId);
  const safeStatus = ['draft', 'active', 'archived'].includes(defaultStatus) ? defaultStatus : 'active';
  const safeDupMode = ['skip', 'update', 'create_new'].includes(duplicateMode) ? duplicateMode : 'skip';

  const { layout, items } = await extractItemsFromZip(zipFilePath);
  const cache = createCatalogCache();
  await cache.ensureLoaded();

  const warnings = [];
  if (!isCloudinaryConfigured && !dryRun) {
    warnings.push(
      'Cloudinary is not configured on the server. Images inside the ZIP will be stored as memory:// placeholders unless CLOUDINARY_* env vars are set.'
    );
  }

  const results = await runWithConcurrency(items, dryRun ? 8 : 3, async (item) => {
    const { product, imageEntries, externalImageUrls } = item;
    const totalImages = imageEntries.length + externalImageUrls.length;

    if (product._parseError) {
      return {
        source: product.sourceLabel,
        name: product.name,
        status: 'error',
        message: product._parseError,
        imageCount: 0,
        variantCount: 0,
      };
    }

    if (!product.name) {
      return {
        source: product.sourceLabel,
        name: '(missing name)',
        status: 'error',
        message: 'Product name is required',
        imageCount: totalImages,
        variantCount: product.variants.length,
      };
    }

    if (product.basePrice === null || product.basePrice < 0) {
      return {
        source: product.sourceLabel,
        name: product.name,
        status: 'error',
        message: 'Valid non-negative basePrice / price is required',
        imageCount: totalImages,
        variantCount: product.variants.length,
      };
    }

    try {
      const brand = await cache.resolveBrand(product.brand, {
        defaultBrandId: parsedDefaultBrandId,
        autoCreate: autoCreateTaxonomy,
        dryRun,
      });
      if (!brand) {
        return {
          source: product.sourceLabel,
          name: product.name,
          status: 'error',
          message: product.brand
            ? `Brand "${product.brand}" not found (enable auto-create or select a default brand)`
            : 'Brand is required (add "brand" in file or select a Default Brand)',
          imageCount: totalImages,
          variantCount: product.variants.length,
        };
      }

      const category = await cache.resolveCategory(product.category, {
        defaultCategoryId: parsedDefaultCategoryId,
        autoCreate: autoCreateTaxonomy,
        dryRun,
      });
      if (!category) {
        return {
          source: product.sourceLabel,
          name: product.name,
          status: 'error',
          message: product.category
            ? `Category "${product.category}" not found (enable auto-create or select a default category)`
            : 'Category is required (add "category" in file or select a Default Category)',
          imageCount: totalImages,
          variantCount: product.variants.length,
        };
      }

      const subCategory = product.subCategory
        ? await cache.resolveCategory(product.subCategory, {
            defaultCategoryId: null,
            parentId: category.id || null,
            autoCreate: autoCreateTaxonomy,
            dryRun,
          })
        : null;

      const collectionIds = await cache.resolveCollections(product.collections, {
        autoCreate: autoCreateTaxonomy,
        dryRun,
      });

      const baseSlug = slugify(product.slug || product.name);
      const existing = await productRepository.findBySlug(baseSlug, { populate: false });

      if (existing && safeDupMode === 'skip') {
        return {
          source: product.sourceLabel,
          name: product.name,
          slug: existing.slug,
          productId: existing.id,
          status: 'skipped',
          message: `Product with slug "${baseSlug}" already exists`,
          imageCount: totalImages,
          variantCount: product.variants.length,
        };
      }

      if (dryRun) {
        return {
          source: product.sourceLabel,
          name: product.name,
          slug: existing && safeDupMode === 'update' ? existing.slug : baseSlug,
          productId: existing?.id,
          brand: brand.name || `#${brand.id}`,
          category: category.name || `#${category.id}`,
          basePrice: product.basePrice,
          status: existing && safeDupMode === 'update' ? 'would_update' : 'would_create',
          message:
            existing && safeDupMode === 'update'
              ? 'Valid — will update existing product'
              : `Valid — ready to create (${totalImages} image${totalImages === 1 ? '' : 's'}, ${product.variants.length} variant${product.variants.length === 1 ? '' : 's'})`,
          imageCount: totalImages,
          variantCount: product.variants.length,
        };
      }

      // Upload images from ZIP to Cloudinary / media storage
      const uploadedUrls = await uploadImageEntries(imageEntries);
      const finalImages = [...externalImageUrls, ...uploadedUrls];

      const productData = {
        name: product.name,
        description: product.description,
        details: product.details,
        specs: product.specs,
        brandId: brand.id,
        categoryId: category.id,
        subCategoryId: subCategory?.id || null,
        collectionIds: collectionIds.length ? collectionIds : undefined,
        basePrice: toNumber(product.basePrice),
        comparePrice: product.comparePrice != null ? toNumber(product.comparePrice) : null,
        tags: product.tags,
        status: product.status || safeStatus,
        featured: product.featured,
        trending: product.trending,
        newArrival: product.newArrival,
        bestSeller: product.bestSeller,
        vipEarlyAccess: product.vipEarlyAccess,
        seoTitle: product.seoTitle,
        seoDescription: product.seoDescription,
        seoKeywords: product.seoKeywords,
        weight: toNumber(product.weight, 0),
        badge: product.badge,
      };

      if (existing && safeDupMode === 'update') {
        if (finalImages.length) productData.images = finalImages;
        await productRepository.updateById(existing.id, productData);
        const variantCount = await upsertVariants(
          existing.id,
          existing.slug,
          product.basePrice,
          product.variants,
          { replaceExisting: true }
        );
        scheduleMetaAfterBulk(existing.id, 'product_updated');
        return {
          source: product.sourceLabel,
          name: product.name,
          slug: existing.slug,
          productId: existing.id,
          status: 'updated',
          message: `Updated (${finalImages.length} images, ${variantCount} variants)`,
          imageCount: finalImages.length,
          variantCount,
        };
      }

      const uniqueSlug = await ensureUniqueSlug(product.slug || product.name);
      const created = await productRepository.create({
        ...productData,
        slug: uniqueSlug,
        images: finalImages,
      });

      const variantCount = await upsertVariants(created.id, uniqueSlug, product.basePrice, product.variants);
      scheduleMetaAfterBulk(created.id, 'product_created');

      return {
        source: product.sourceLabel,
        name: created.name,
        slug: created.slug,
        productId: created.id,
        status: 'created',
        message: `Created (${finalImages.length} images, ${variantCount} variants)`,
        imageCount: finalImages.length,
        variantCount,
      };
    } catch (err) {
      logger.warn('Bulk product import item failed', { source: product.sourceLabel, error: err.message });
      return {
        source: product.sourceLabel,
        name: product.name,
        status: 'error',
        message: err.message || 'Failed to import product',
        imageCount: totalImages,
        variantCount: product.variants.length,
      };
    }
  });

  const summary = {
    layout,
    dryRun: Boolean(dryRun),
    total: results.length,
    created: results.filter((r) => r.status === 'created' || r.status === 'would_create').length,
    updated: results.filter((r) => r.status === 'updated' || r.status === 'would_update').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    failed: results.filter((r) => r.status === 'error').length,
  };

  return { summary, warnings, results };
}

function scheduleMetaAfterBulk(productId, reason) {
  try {
    const { scheduleMarkPending } = require('./meta/metaSync.service');
    scheduleMarkPending(productId, reason);
    const metaCatalogApi = require('./meta/metaCatalogApi.service');
    metaCatalogApi.scheduleSyncProduct(productId, reason);
  } catch {
    /* non-blocking */
  }
  try {
    const { scheduleOrganicPost } = require('./meta/metaOrganicPublish.service');
    scheduleOrganicPost(productId, reason, { force: reason === 'product_created' });
  } catch {
    /* non-blocking */
  }
}

function buildTemplateZipBuffer() {
  const zip = new AdmZip();

  const readme = `SCOSHA Bulk Product ZIP Import Guide
====================================

You can organize your ZIP file in EITHER of these two ways:

OPTION 1: One folder per product (Recommended)
----------------------------------------------
your-products.zip
  product-1/
    product.json       (required - product details)
    1.jpg              (optional - product images, auto-detected)
    2.png
  product-2/
    product.json
    cover.webp

If "images" is omitted from product.json, ALL image files (.jpg, .jpeg, .png, .webp, .gif)
inside that product's folder (or its images/ subfolder) are uploaded automatically in filename order.

OPTION 2: Single CSV / XLSX / JSON manifest at the root
-------------------------------------------------------
your-products.zip
  products.csv         (or products.xlsx or products.json)
  images/
    shirt-front.jpg
    shirt-back.jpg

In products.csv / products.xlsx, put image filenames in the "images" column separated by commas or "|".
Example: images/shirt-front.jpg, images/shirt-back.jpg

Supported fields:
- name (required)
- basePrice or price (required, number)
- comparePrice (optional, number)
- brand (optional if you pick a Default Brand in the Admin UI)
- category (optional if you pick a Default Category in the Admin UI)
- subCategory (optional)
- collections (optional, array or comma-separated)
- description (optional)
- details (optional, array or "|" / newline separated)
- specs (optional, JSON object like {"Fabric":"Cotton","Fit":"Relaxed"})
- tags (optional, array or comma-separated)
- status (optional: draft | active | archived)
- badge (optional, e.g. "New", "Bestseller")
- weight (optional, number)
- featured, trending, newArrival, bestSeller, vipEarlyAccess (optional booleans)
- variants (optional array in JSON):
  [{ "colorName": "Black", "colorHex": "#000000", "size": "M", "sku": "SCO-001-BLK-M", "price": 45, "stock": 12 }]
`;

  const sampleJson1 = JSON.stringify(
    {
      name: 'Classic Linen Shirt',
      slug: 'classic-linen-shirt',
      description: 'Breathable pure linen button-down shirt tailored for everyday wear.',
      details: ['100% European linen', 'Relaxed regular fit', 'Mother-of-pearl buttons'],
      specs: { Fabric: '100% Linen', Fit: 'Relaxed', Care: 'Machine wash cold' },
      brand: 'SCOSHA',
      category: 'Clothes',
      subCategory: 'Shirts',
      basePrice: 59.99,
      comparePrice: 79.99,
      tags: ['linen', 'summer', 'shirt'],
      status: 'active',
      featured: false,
      newArrival: true,
      badge: 'New',
      weight: 0.35,
      variants: [
        { colorName: 'Ivory', colorHex: '#F5F1E8', size: 'S', stock: 10 },
        { colorName: 'Ivory', colorHex: '#F5F1E8', size: 'M', stock: 15 },
        { colorName: 'Ivory', colorHex: '#F5F1E8', size: 'L', stock: 8 },
      ],
    },
    null,
    2
  );

  const sampleJson2 = JSON.stringify(
    {
      name: 'Minimal Ceramic Lamp',
      description: 'Warm matte ceramic table lamp with pleated linen shade.',
      brand: 'SCOSHA',
      category: 'Furniture',
      basePrice: 120,
      tags: ['lighting', 'ceramic', 'decor'],
      status: 'draft',
      weight: 2.1,
    },
    null,
    2
  );

  const sampleCsv = [
    'name,brand,category,subCategory,basePrice,comparePrice,description,tags,status,sizes,color,colorHex,stock,images',
    '"Classic Linen Shirt",SCOSHA,Clothes,Shirts,59.99,79.99,"Breathable pure linen shirt.","linen,summer",active,"S,M,L",Ivory,#F5F1E8,12,""',
    '"Minimal Ceramic Lamp",SCOSHA,Furniture,,120,,"Warm matte ceramic table lamp.","lighting,decor",draft,,Sand,#D8CFC4,5,""',
  ].join('\n');

  zip.addFile('README.txt', Buffer.from(readme, 'utf8'));
  zip.addFile('sample-product-1/product.json', Buffer.from(sampleJson1, 'utf8'));
  zip.addFile('sample-product-2/product.json', Buffer.from(sampleJson2, 'utf8'));
  zip.addFile('alternative-csv-example/products.csv', Buffer.from(sampleCsv, 'utf8'));

  return zip.toBuffer();
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // best-effort cleanup
  }
}

module.exports = {
  importProductsFromZip,
  buildTemplateZipBuffer,
  extractItemsFromZip,
  normalizeEntryPath,
  parseCsvText,
  parseProductDetailXlsx,
  safeUnlink,
};
