const { asyncHandler } = require('../utils/asyncHandler');
const { ApiResponse } = require('../utils/ApiResponse');
const { ApiError } = require('../utils/ApiError');
const {
  importProductsFromZip,
  buildTemplateZipBuffer,
  safeUnlink,
} = require('../services/productBulkImport.service');

const parseFlag = (val, fallback = false) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (['true', '1', 'yes'].includes(v)) return true;
    if (['false', '0', 'no'].includes(v)) return false;
  }
  return fallback;
};

const downloadTemplate = asyncHandler(async (_req, res) => {
  const buffer = buildTemplateZipBuffer();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="scosha-products-import-template.zip"');
  res.setHeader('Content-Length', buffer.length);
  return res.status(200).send(buffer);
});

const importZip = asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file || !file.path) {
    throw ApiError.badRequest('Please upload a .zip file in the "file" field.');
  }

  try {
    const result = await importProductsFromZip(file.path, {
      defaultBrandId: req.body?.defaultBrandId || null,
      defaultCategoryId: req.body?.defaultCategoryId || null,
      defaultStatus: req.body?.defaultStatus || 'active',
      duplicateMode: req.body?.duplicateMode || 'skip',
      autoCreateTaxonomy: parseFlag(req.body?.autoCreateTaxonomy, true),
      dryRun: parseFlag(req.body?.dryRun, false),
    });

    const msg = result.summary.dryRun
      ? `Preview complete: ${result.summary.total} product(s) checked`
      : `Import complete: ${result.summary.created} created, ${result.summary.updated} updated, ${result.summary.skipped} skipped, ${result.summary.failed} failed`;

    return ApiResponse.success(res, result, msg);
  } finally {
    safeUnlink(file.path);
  }
});

module.exports = {
  downloadTemplate,
  importZip,
};
