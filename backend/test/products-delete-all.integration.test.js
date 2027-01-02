const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

test.before(async () => {
  await h.startApp();
});

test.after(async () => {
  await h.cleanup();
  await h.stopApp();
  await h.prisma.$disconnect();
});

async function createSuperAdmin() {
  const role =
    (await h.prisma.role.findUnique({ where: { name: 'Super Admin' } })) ||
    (await h.prisma.role.create({
      data: { name: 'Super Admin', description: 'Full system access', isSystem: true },
    }));
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
  const admin = await h.prisma.admin.create({
    data: {
      name: `Super ${suffix}`,
      email: `${suffix}-super@example.test`,
      passwordHash: 'unused-in-token-tests',
      roleId: role.id,
    },
  });
  const { generateAccessToken } = require('../src/utils/tokens');
  const token = generateAccessToken({ id: admin.id, email: admin.email }, 'admin');
  return { admin, token, createdRole: role.name === 'Super Admin' ? null : role };
}

test('delete-all archives every live product, keeps order history, and requires Super Admin + confirm', async () => {
  const snapshot = await h.prisma.product.findMany({ select: { id: true, status: true } });
  const catalog = await h.createCatalog({ variants: [{ price: 25, stock: 4 }] });
  const draft = await h.createCatalog({
    variants: [{ price: 12, stock: 2 }],
    productStatus: 'draft',
  });
  const customer = await h.createCustomer();
  await h.addToCart(customer.user.id, catalog.variants[0], 1);

  let order = null;
  order = await h.prisma.order.create({
    data: {
      orderNumber: `TEST-${h.RUN_ID}`,
      userId: customer.user.id,
      subtotal: 25,
      total: 25,
      shipName: customer.user.name,
      shipPhone: '+15550000000',
      shipLine1: '1 Test Street',
      shipCity: 'Testville',
      shipState: 'CA',
      shipZip: '90001',
      shipCountry: 'US',
      items: {
        create: {
          productId: catalog.product.id,
          variantId: catalog.variants[0].id,
          name: catalog.product.name,
          sku: catalog.variants[0].sku,
          unitPrice: 25,
          quantity: 1,
        },
      },
    },
    include: { items: true },
  });

  const staff = await h.createAdmin({ permissions: [['products', 'delete']] });
  const superAdmin = await createSuperAdmin();

  try {
    const anonymous = await h.api('/admin/products/delete-all', {
      method: 'POST',
      body: { confirm: 'DELETE ALL' },
    });
    assert.equal(anonymous.status, 401);

    const asStaff = await h.api('/admin/products/delete-all', {
      method: 'POST',
      token: staff.token,
      body: { confirm: 'DELETE ALL' },
    });
    assert.equal(asStaff.status, 403);

    const missingConfirm = await h.api('/admin/products/delete-all', {
      method: 'POST',
      token: superAdmin.token,
      body: {},
    });
    assert.equal(missingConfirm.status, 400);

    const wrongConfirm = await h.api('/admin/products/delete-all', {
      method: 'POST',
      token: superAdmin.token,
      body: { confirm: 'delete all' },
    });
    assert.equal(wrongConfirm.status, 400);

    const stillActive = await h.prisma.product.findUnique({ where: { id: catalog.product.id } });
    assert.equal(stillActive.status, 'active');

    const result = await h.api('/admin/products/delete-all', {
      method: 'POST',
      token: superAdmin.token,
      body: { confirm: 'DELETE ALL' },
    });
    assert.equal(result.status, 200);
    assert.ok(result.json.data.deleted >= 2);

    const archivedActive = await h.prisma.product.findUnique({ where: { id: catalog.product.id } });
    const archivedDraft = await h.prisma.product.findUnique({ where: { id: draft.product.id } });
    assert.equal(archivedActive.status, 'archived');
    assert.equal(archivedDraft.status, 'archived');

    const variant = await h.prisma.productVariant.findUnique({ where: { id: catalog.variants[0].id } });
    assert.ok(variant, 'variants stay with the archived product');

    const keptOrder = await h.prisma.order.findUnique({
      where: { id: order.id },
      include: { items: true },
    });
    assert.equal(keptOrder.items.length, 1);
    assert.equal(keptOrder.items[0].productId, catalog.product.id);
    assert.equal(keptOrder.items[0].variantId, catalog.variants[0].id);
    assert.equal(keptOrder.items[0].name, catalog.product.name);

    const audit = await h.prisma.auditLog.findFirst({
      where: { adminId: superAdmin.admin.id, action: 'delete_all', entity: 'Product' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(audit, 'bulk delete is written to the audit log');
  } finally {
    for (const row of snapshot) {
      await h.prisma.product.update({
        where: { id: row.id },
        data: { status: row.status },
      }).catch(() => {});
    }
    if (order?.id) {
      await h.prisma.order.deleteMany({ where: { id: order.id } }).catch(() => {});
    }
    await h.prisma.auditLog.deleteMany({ where: { adminId: superAdmin.admin.id } }).catch(() => {});
    await h.prisma.admin.deleteMany({ where: { id: superAdmin.admin.id } }).catch(() => {});
    if (superAdmin.createdRole) {
      await h.prisma.role.deleteMany({ where: { id: superAdmin.createdRole.id } }).catch(() => {});
    }
  }
});
