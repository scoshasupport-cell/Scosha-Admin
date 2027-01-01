const metaFeedService = require('../services/meta/metaFeed.service');
const logger = require('../utils/logger');
const { ApiError } = require('../utils/ApiError');

async function getProductFeed(req, res, next) {
  try {
    logger.info('Meta product feed requested', {
      ip: req.ip,
      path: req.originalUrl?.split('?')[0],
      ua: (req.get('user-agent') || '').slice(0, 120),
    });

    await metaFeedService.streamProductFeed(res);
  } catch (err) {
    if (!res.headersSent) {
      next(err instanceof Error ? err : ApiError.internal('Feed generation failed'));
      return;
    }
    logger.error('Meta feed stream error after headers sent', {
      error: err instanceof Error ? err.message : String(err),
    });
    try {
      res.end();
    } catch {
      /* ignore */
    }
  }
}

module.exports = {
  getProductFeed,
};
