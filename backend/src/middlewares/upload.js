const os = require('os');
const path = require('path');
const multer = require('multer');
const { CloudinaryStorage } = require('../utils/cloudinaryStorage');
const { cloudinary, isConfigured } = require('../config/cloudinary');
const { env } = require('../config/env');
const { ApiError } = require('../utils/ApiError');

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function sanitizePublicId(originalname) {
  // Keep public_ids short so Cloudinary URLs stay well under DB/index limits.
  const stem = String(originalname || 'file')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${Date.now()}-${stem || 'image'}-${rand}`;
}

function fileFilter(_req, file, cb) {
  if (!ALLOWED_MIME.has(file.mimetype)) {
    return cb(ApiError.badRequest(`Unsupported file type: ${file.mimetype}`), false);
  }
  return cb(null, true);
}

function buildStorage(defaultFolder) {
  if (!isConfigured) {
    return multer.memoryStorage();
  }

  return new CloudinaryStorage({
    cloudinary,
    params: async (req, file) => {
      const bodyFolder =
        typeof req.body?.folder === 'string' && req.body.folder.trim()
          ? req.body.folder.trim().replace(/[^a-zA-Z0-9/_-]/g, '')
          : '';
      const folder = bodyFolder || defaultFolder || 'media';
      return {
        folder: `${env.CLOUDINARY_FOLDER}/${folder}`.replace(/\/+/g, '/'),
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
        public_id: sanitizePublicId(file.originalname),
        // Incoming upload transforms must not use f_auto (delivery-only).
        transformation: [{ quality: 'auto' }],
      };
    },
  });
}

/**
 * Multer uploader for catalog media (multiple images).
 * Uses Cloudinary storage when configured; otherwise memory storage
 * so media.service can stream buffers to Cloudinary or store placeholders.
 */
function createUploadMiddleware(options = {}) {
  const {
    folder = 'products',
    maxCount = 10,
    fieldName = 'images',
    fileSize = 5 * 1024 * 1024,
  } = options;

  const upload = multer({
    storage: buildStorage(folder),
    limits: { fileSize, files: maxCount },
    fileFilter,
  });

  return upload.array(fieldName, maxCount);
}

const uploadProductImages = createUploadMiddleware({ folder: 'products', maxCount: 10 });
const uploadBrandImages = createUploadMiddleware({ folder: 'brands', maxCount: 5 });
const uploadCategoryImages = createUploadMiddleware({ folder: 'categories', maxCount: 5 });
const uploadMedia = createUploadMiddleware({ folder: 'media', maxCount: 20, fieldName: 'files' });

const ZIP_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
  'application/octet-stream',
]);

const uploadBulkZip = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => {
      const rand = Math.random().toString(36).slice(2, 10);
      const ext = path.extname(file.originalname || '').toLowerCase() === '.zip' ? '.zip' : '.zip';
      cb(null, `scosha-bulk-${Date.now()}-${rand}${ext}`);
    },
  }),
  limits: {
    fileSize: 200 * 1024 * 1024, // 200 MB
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.zip' && !ZIP_MIME_TYPES.has(file.mimetype)) {
      return cb(ApiError.badRequest('Only .zip files are allowed for bulk product import'), false);
    }
    if (ext !== '.zip') {
      return cb(ApiError.badRequest('File must have a .zip extension'), false);
    }
    return cb(null, true);
  },
}).single('file');

module.exports = {
  createUploadMiddleware,
  uploadProductImages,
  uploadBrandImages,
  uploadCategoryImages,
  uploadMedia,
  uploadBulkZip,
  ALLOWED_MIME,
  fileFilter,
  sanitizePublicId,
};
