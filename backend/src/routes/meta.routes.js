const express = require('express');
const metaFeedController = require('../controllers/metaFeed.controller');
const { requireMetaFeedToken } = require('../middlewares/metaFeedAuth');
const { metaFeedLimiter } = require('../middlewares/rateLimiter');

const router = express.Router();

/**
 * Public Meta Commerce Manager product feed (TSV).
 * Auth: access_token query param, X-Catalog-Feed-Token header, or Bearer token.
 */
router.get(
  '/product-feed',
  metaFeedLimiter,
  requireMetaFeedToken,
  metaFeedController.getProductFeed
);

module.exports = router;
