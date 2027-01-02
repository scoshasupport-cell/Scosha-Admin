const { prisma } = require('../config/prisma');
const { ApiError } = require('../utils/ApiError');
const { USER_STATUS } = require('../constants/commerce');
const { getPagination, paginatedResponse, getSort, toPrismaOrderBy } = require('../utils/pagination');
const { withLegacyId } = require('../utils/prismaHelpers');
const { logAdminAction } = require('../utils/audit');
const { PAID_STATUSES } = require('./dashboard.service');

const USER_SAFE_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  isEmailVerified: true,
  roleId: true,
  status: true,
  lastLogin: true,
  avatar: true,
  isVip: true,
  vipUnlockedAt: true,
  vipPendingDiscountPercent: true,
  freeDeliveryCredits: true,
  vipCongratsSeen: true,
  vipEarlyAccess: true,
  createdAt: true,
  updatedAt: true,
};

function num(v) {
  if (v == null) return 0;
  return Number(v);
}

function mapCustomer(user, extras = {}) {
  return withLegacyId({ ...user, ...extras });
}

async function list(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const orderBy = toPrismaOrderBy(getSort(query, '-createdAt'));
  // Default Active tab hides archived and legacy anonymized accounts.
  const where = {};
  if (query.status === USER_STATUS.ARCHIVED) {
    where.status = USER_STATUS.ARCHIVED;
  } else if (query.status === USER_STATUS.BANNED) {
    where.status = USER_STATUS.BANNED;
  } else if (query.status === USER_STATUS.DELETED) {
    where.status = USER_STATUS.DELETED;
  } else {
    where.status = { notIn: [USER_STATUS.ARCHIVED, USER_STATUS.DELETED] };
  }
  if (query.isVip === 'true' || query.isVip === true) where.isVip = true;
  if (query.isVip === 'false' || query.isVip === false) where.isVip = false;
  if (query.q) {
    where.OR = [
      { name: { contains: query.q } },
      { email: { contains: query.q } },
      { phone: { contains: query.q } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, select: USER_SAFE_SELECT, orderBy, skip, take: limit }),
    prisma.user.count({ where }),
  ]);

  const ids = rows.map((u) => u.id);
  const [orderGroups, spentGroups] = ids.length
    ? await Promise.all([
        prisma.order.groupBy({
          by: ['userId'],
          where: { userId: { in: ids } },
          _count: { _all: true },
        }),
        prisma.order.groupBy({
          by: ['userId'],
          where: { userId: { in: ids }, status: { in: PAID_STATUSES } },
          _sum: { total: true },
        }),
      ])
    : [[], []];

  const orderCountMap = new Map(orderGroups.map((g) => [g.userId, g._count._all]));
  const spentMap = new Map(spentGroups.map((g) => [g.userId, num(g._sum.total)]));

  const data = rows.map((u) =>
    mapCustomer(u, {
      ordersCount: orderCountMap.get(u.id) || 0,
      totalSpent: spentMap.get(u.id) || 0,
    })
  );

  return paginatedResponse(data, total, page, limit);
}

async function getById(id) {
  const userId = Number(id);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_SAFE_SELECT,
  });
  if (!user) throw ApiError.notFound('Customer not found');

  const [orders, addresses, ordersCount, spentAgg] = await Promise.all([
    prisma.order.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.address.findMany({ where: { userId } }),
    prisma.order.count({ where: { userId } }),
    prisma.order.aggregate({
      where: { userId, status: { in: PAID_STATUSES } },
      _sum: { total: true },
    }),
  ]);

  const totalSpent = num(spentAgg._sum.total);

  return mapCustomer(user, {
    addresses,
    recentOrders: orders.map((o) => ({
      ...o,
      subtotal: num(o.subtotal),
      total: num(o.total),
      couponDiscount: num(o.couponDiscount),
      shippingCharge: num(o.shippingCharge),
      tax: num(o.tax),
    })),
    ordersCount,
    totalSpent,
    stats: {
      ordersCount,
      totalSpent,
    },
  });
}

async function archive(id, adminId, req) {
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw ApiError.badRequest('Invalid customer id');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_SAFE_SELECT,
  });
  if (!user) throw ApiError.notFound('Customer not found');
  if (user.status === USER_STATUS.DELETED) {
    throw ApiError.badRequest('This customer account was already removed and cannot be archived');
  }
  if (user.status === USER_STATUS.ARCHIVED) {
    return { id: userId, _id: userId, status: USER_STATUS.ARCHIVED, mode: 'archived' };
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      status: USER_STATUS.ARCHIVED,
      refreshTokenHash: null,
      tokenVersion: { increment: 1 },
      otpCode: null,
      otpExpiry: null,
      resetPasswordToken: null,
      resetPasswordExpiry: null,
    },
    select: USER_SAFE_SELECT,
  });

  await logAdminAction(adminId, 'archive', 'Customer', userId, user, updated, req);
  return { ...mapCustomer(updated), mode: 'archived' };
}

async function restore(id, adminId, req) {
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw ApiError.badRequest('Invalid customer id');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: USER_SAFE_SELECT,
  });
  if (!user) throw ApiError.notFound('Customer not found');
  if (user.status === USER_STATUS.DELETED) {
    throw ApiError.badRequest('This customer account was anonymized and cannot be restored');
  }
  if (user.status !== USER_STATUS.ARCHIVED) {
    throw ApiError.badRequest('Only archived customers can be restored');
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { status: USER_STATUS.ACTIVE },
    select: USER_SAFE_SELECT,
  });

  await logAdminAction(adminId, 'restore', 'Customer', userId, user, updated, req);
  return { ...mapCustomer(updated), mode: 'restored' };
}

module.exports = { list, getById, archive, restore, remove: archive };
