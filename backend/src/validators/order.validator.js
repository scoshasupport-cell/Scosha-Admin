const { z } = require('zod');
const { objectId, idParams } = require('./brand.validator');

const deliveryMethod = z.enum(['standard', 'express']);

const orderStatus = z.enum([
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
  'returned',
]);

const checkoutBody = z.object({
  addressId: objectId,
  deliveryMethod: deliveryMethod.default('standard'),
  couponCode: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const previewBody = checkoutBody.omit({ notes: true });

const createOrderBody = checkoutBody;

const updateStatusBody = z.object({
  status: orderStatus,
  note: z.string().trim().max(500).optional(),
});

const refundBody = z.object({
  note: z.string().trim().max(500).optional(),
});

const returnBody = z.object({
  reason: z.string().trim().max(500).optional().nullable(),
  refundAmount: z.coerce.number().nonnegative().optional().nullable(),
  items: z
    .array(
      z.object({
        orderItemId: objectId,
        quantity: z.coerce.number().int().positive(),
      })
    )
    .optional(),
});

const trackingBody = z.object({
  trackingNumber: z.string().trim().min(1).max(120),
});

const listOrdersQuery = z
  .object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    sort: z.string().optional(),
    status: orderStatus.optional(),
    returns: z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).optional(),
    q: z.string().optional(),
    userId: objectId.optional(),
    dateFrom: z.coerce.date().optional(),
    dateTo: z.coerce.date().optional(),
  })
  .passthrough();

const myOrdersQuery = z
  .object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    sort: z.string().optional(),
    status: orderStatus.optional(),
  })
  .passthrough();

module.exports = {
  objectId,
  idParams,
  deliveryMethod,
  orderStatus,
  previewBody,
  createOrderBody,
  updateStatusBody,
  refundBody,
  returnBody,
  trackingBody,
  listOrdersQuery,
  myOrdersQuery,
};
