const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { generateAccessToken } = require('../src/utils/tokens');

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
  return { admin, token: generateAccessToken({ id: admin.id, email: admin.email }, 'admin') };
}

async function placeOrder(customer, variant, quantity = 1) {
  await h.addToCart(customer.user.id, variant, quantity);
  const res = await h.api('/orders', {
    method: 'POST',
    token: customer.token,
    body: { addressId: customer.address.id },
  });
  assert.equal(res.status, 201, res.text);
  return res.json.data;
}

async function markDelivered(orderId, token) {
  for (const status of ['shipped', 'delivered']) {
    const res = await h.api(`/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      token,
      body: { status },
    });
    assert.equal(res.status, 200, res.text);
  }
}

test('permanent delete keeps orders, wipes PII, and frees the email', async () => {
  const customer = await h.createCustomer();
  const { variants, product } = await h.createCatalog({ variants: [{ price: 18, stock: 5 }] });
  const order = await placeOrder(customer, variants[0]);
  await h.prisma.review.create({
    data: {
      userId: customer.user.id,
      productId: product.id,
      rating: 4,
      title: 'Kept',
      text: 'Review stays',
      status: 'approved',
    },
  });
  await h.prisma.newsletter.create({
    data: { email: customer.user.email, status: 'subscribed' },
  });

  const staff = await h.createAdmin({ permissions: [['customers', 'delete']] });
  const denied = await h.api(`/admin/customers/${customer.user.id}/permanent-delete`, {
    method: 'POST',
    token: staff.token,
    body: { confirm: 'DELETE' },
  });
  assert.equal(denied.status, 403, denied.text);

  const superAdmin = await createSuperAdmin();
  const missingConfirm = await h.api(`/admin/customers/${customer.user.id}/permanent-delete`, {
    method: 'POST',
    token: superAdmin.token,
    body: { confirm: 'nope' },
  });
  assert.equal(missingConfirm.status, 400, missingConfirm.text);

  const res = await h.api(`/admin/customers/${customer.user.id}/permanent-delete`, {
    method: 'POST',
    token: superAdmin.token,
    body: { confirm: customer.user.email },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.data.mode, 'permanently_deleted');

  const user = await h.prisma.user.findUnique({ where: { id: customer.user.id } });
  assert.equal(user.status, 'deleted');
  assert.equal(user.name, 'Deleted customer');
  assert.equal(user.email, null);
  assert.equal(user.phone, null);
  assert.equal(user.refreshTokenHash, null);
  assert.equal(await h.prisma.address.count({ where: { userId: customer.user.id } }), 0);
  assert.equal(await h.prisma.review.count({ where: { userId: customer.user.id } }), 1);
  assert.equal(await h.prisma.newsletter.count({ where: { email: customer.user.email } }), 0);

  const kept = await h.prisma.order.findUnique({
    where: { id: order.id },
    include: { items: true, user: true },
  });
  assert.ok(kept);
  assert.equal(kept.items.length, 1);
  assert.equal(kept.total.toString(), order.total.toString());
  assert.equal(kept.user.name, 'Deleted customer');
  assert.equal(kept.shipName, 'Deleted customer');
  assert.equal(kept.shipEmail, null);

  const adminOrder = await h.api(`/admin/orders/${order.id}`, { token: superAdmin.token });
  assert.equal(adminOrder.status, 200, adminOrder.text);
  const orderUser = adminOrder.json.data.user || adminOrder.json.data.userId;
  assert.equal(orderUser.name, 'Deleted customer');

  const reuse = await h.api('/auth/register', {
    method: 'POST',
    body: { name: 'Reuse Email', email: customer.user.email, password: 'Passw0rd!test' },
  });
  assert.ok([200, 201].includes(reuse.status), reuse.text);
  const created = await h.prisma.user.findUnique({ where: { email: customer.user.email } });
  if (created) await h.prisma.user.delete({ where: { id: created.id } }).catch(() => {});
  await h.prisma.admin.delete({ where: { id: superAdmin.admin.id } }).catch(() => {});
});

test('partial and full returns restore stock and update status', async () => {
  const customer = await h.createCustomer();
  const { variants } = await h.createCatalog({ variants: [{ price: 20, stock: 6 }] });
  const admin = await h.createAdmin({
    permissions: [
      ['orders', 'read'],
      ['orders', 'update'],
    ],
  });

  const partialOrder = await placeOrder(customer, variants[0], 2);
  await markDelivered(partialOrder.id, admin.token);
  assert.equal(await h.variantStock(variants[0].id), 4);

  const detail = await h.api(`/admin/orders/${partialOrder.id}`, { token: admin.token });
  const itemId = detail.json.data.items[0].id;
  const partial = await h.api(`/admin/orders/${partialOrder.id}/returns`, {
    method: 'POST',
    token: admin.token,
    body: { reason: 'Wrong size', items: [{ orderItemId: itemId, quantity: 1 }] },
  });
  assert.equal(partial.status, 200, partial.text);
  assert.equal(partial.json.data.status, 'delivered');
  assert.equal(partial.json.data.partiallyReturned, true);
  assert.equal(partial.json.data.returns.length, 1);
  assert.equal(await h.variantStock(variants[0].id), 5);

  const listed = await h.api('/admin/orders?returns=true', { token: admin.token });
  assert.equal(listed.status, 200, listed.text);
  assert.ok(listed.json.data.some((row) => row.id === partialOrder.id));

  const fullOrder = await placeOrder(customer, variants[0], 1);
  await markDelivered(fullOrder.id, admin.token);
  const full = await h.api(`/admin/orders/${fullOrder.id}/returns`, {
    method: 'POST',
    token: admin.token,
    body: { reason: 'Damaged' },
  });
  assert.equal(full.status, 200, full.text);
  assert.equal(full.json.data.status, 'returned');
  assert.equal(await h.variantStock(variants[0].id), 5);

  const movement = await h.prisma.stockMovement.findFirst({
    where: { orderId: fullOrder.id, reason: 'return' },
  });
  assert.ok(movement);
  assert.equal(movement.quantity, 1);
});
