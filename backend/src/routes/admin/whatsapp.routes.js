const express = require('express');
const whatsappController = require('../../controllers/whatsapp.controller');
const { validate } = require('../../middlewares/validate');
const { authenticateAdmin, requirePermission } = require('../../middlewares/auth');
const { pairSchema, setupGroupSchema } = require('../../validators/whatsapp.validator');

const router = express.Router();

router.use(authenticateAdmin);

router.get('/status', requirePermission('settings', 'read'), whatsappController.status);
router.post('/pair', requirePermission('settings', 'update'), validate(pairSchema), whatsappController.pair);
router.post('/unlink', requirePermission('settings', 'update'), whatsappController.unlink);
router.post(
  '/setup-group',
  requirePermission('settings', 'update'),
  validate(setupGroupSchema),
  whatsappController.setupGroup
);
router.post('/test', requirePermission('settings', 'update'), whatsappController.testMessage);

module.exports = router;
