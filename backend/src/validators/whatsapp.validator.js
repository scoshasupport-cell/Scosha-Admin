const { z } = require('zod');
const { normalizeInternational } = require('../utils/phone');

const internationalPhone = z
  .string()
  .trim()
  .refine((value) => Boolean(normalizeInternational(value)), {
    message: 'Use international format, for example +961…',
  })
  .transform((value) => normalizeInternational(value));

const pairSchema = z.object({
  phone: internationalPhone,
});

const setupGroupSchema = z.object({
  groupName: z.string().trim().min(1).max(100).optional(),
  participants: z.array(internationalPhone).max(20).optional(),
});

module.exports = {
  pairSchema,
  setupGroupSchema,
};
