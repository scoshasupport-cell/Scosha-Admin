const express = require('express');
const adminOpsController = require('../../controllers/adminOps.controller');
const { validate } = require('../../middlewares/validate');
const { authenticateAdmin, requirePermission, requireSuperAdmin } = require('../../middlewares/auth');
const { paginationQuery, idParams, permanentDeleteCustomerSchema } = require('../../validators/adminOps.validator');

const router = express.Router();
router.use(authenticateAdmin);

router.get('/', requirePermission('customers', 'read'), validate(paginationQuery, 'query'), adminOpsController.listCustomers);
router.get('/:id', requirePermission('customers', 'read'), validate(idParams, 'params'), adminOpsController.getCustomer);
router.post('/:id/archive', requirePermission('customers', 'delete'), validate(idParams, 'params'), adminOpsController.archiveCustomer);
router.post('/:id/restore', requirePermission('customers', 'delete'), validate(idParams, 'params'), adminOpsController.restoreCustomer);
router.post(
  '/:id/permanent-delete',
  requirePermission('customers', 'delete'),
  requireSuperAdmin,
  validate(idParams, 'params'),
  validate(permanentDeleteCustomerSchema),
  adminOpsController.permanentDeleteCustomer
);
router.delete('/:id', requirePermission('customers', 'delete'), validate(idParams, 'params'), adminOpsController.deleteCustomer);

module.exports = router;
