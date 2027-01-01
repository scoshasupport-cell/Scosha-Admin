#!/usr/bin/env node
/**
 * Create a dedicated QA admin for staging / local only.
 *
 * Usage (staging DB URL required — NEVER point at production):
 *   DATABASE_URL=mysql://... node src/scripts/create-qa-admin.js
 *
 * Prints a one-time password to stdout. Does not email anyone.
 * Refuses to run when NODE_ENV=production unless ALLOW_PROD_QA_ADMIN=1
 * (still strongly discouraged).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { prisma } = require('../config/prisma');
const { env } = require('../config/env');

async function main() {
  if (env.isProd && process.env.ALLOW_PROD_QA_ADMIN !== '1') {
    console.error('Refusing to create QA admin in production. Use staging.');
    process.exit(1);
  }

  const email = (process.env.QA_ADMIN_EMAIL || 'qa.admin@scosha.test').toLowerCase();
  const password =
    process.env.QA_ADMIN_PASSWORD ||
    `Qa!${crypto.randomBytes(9).toString('base64url')}`;

  const role =
    (await prisma.role.findUnique({ where: { name: 'Super Admin' } })) ||
    (await prisma.role.findUnique({ where: { name: 'Admin' } }));
  if (!role) {
    console.error('No Admin/Super Admin role found. Run seed first on staging.');
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, env.BCRYPT_SALT_ROUNDS);
  const existing = await prisma.admin.findUnique({ where: { email } });
  if (existing) {
    await prisma.admin.update({
      where: { email },
      data: { passwordHash, status: 'active', roleId: role.id, name: 'QA Admin' },
    });
    console.log(`Updated existing QA admin: ${email}`);
  } else {
    await prisma.admin.create({
      data: {
        name: 'QA Admin',
        email,
        passwordHash,
        roleId: role.id,
        status: 'active',
      },
    });
    console.log(`Created QA admin: ${email}`);
  }
  console.log(`Password (store in password manager, rotate after audit): ${password}`);
  console.log('Do not commit this password. Do not use on production customer data.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
