const express = require('express');
const metaIntegrationController = require('../../controllers/admin/metaIntegration.controller');
const { authenticateAdmin, requirePermission } = require('../../middlewares/auth');

const router = express.Router();

router.use(authenticateAdmin);

router.get('/status', requirePermission('settings', 'read'), metaIntegrationController.getStatus);
router.post(
  '/feed/refresh',
  requirePermission('settings', 'update'),
  metaIntegrationController.refreshFeed
);
router.get(
  '/feed/preview',
  requirePermission('settings', 'read'),
  metaIntegrationController.previewFeed
);
router.get('/logs', requirePermission('settings', 'read'), metaIntegrationController.listLogs);
router.get(
  '/failed-products',
  requirePermission('settings', 'read'),
  metaIntegrationController.listFailed
);
router.post('/sync', requirePermission('settings', 'update'), metaIntegrationController.syncAll);
router.post(
  '/sync/:productId',
  requirePermission('settings', 'update'),
  metaIntegrationController.syncOne
);
router.post(
  '/organic-post/:productId',
  requirePermission('settings', 'update'),
  metaIntegrationController.organicPostOne
);
router.post(
  '/organic-queue/:productId',
  requirePermission('settings', 'update'),
  metaIntegrationController.organicEnqueueOne
);
router.get(
  '/organic-queue',
  requirePermission('settings', 'read'),
  metaIntegrationController.organicQueue
);
router.post(
  '/organic-batch',
  requirePermission('settings', 'update'),
  metaIntegrationController.organicRunBatch
);

module.exports = router;
