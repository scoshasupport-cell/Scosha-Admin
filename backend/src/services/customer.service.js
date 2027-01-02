const crypto = require('crypto');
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

  const returnRows = ids.length
    ? await prisma.orderReturn.findMany({
        where: { order: { userId: { in: ids }, status: { in: PAID_STATUSES } } },
        select: { refundAmount: true, order: { select: { userId: true } } },
      })
    : [];
  const returnMap = new Map();
  for (const row of returnRows) {
    const uid = row.order.userId;
    returnMap.set(uid, (returnMap.get(uid) || 0) + num(row.refundAmount));
  }

  const orderCountMap = new Map(orderGroups.map((g) => [g.userId, g._count._all]));
  const spentMap = new Map(spentGroups.map((g) => [g.userId, num(g._sum.total)]));

  const data = rows.map((u) =>
    mapCustomer(u, {
      ordersCount: orderCountMap.get(u.id) || 0,
      totalSpent: Math.max(0, (spentMap.get(u.id) || 0) - (returnMap.get(u.id) || 0)),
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

  const [orders, addresses, ordersCount, spentAgg, returns] = await Promise.all([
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
    prisma.orderReturn.findMany({
      where: { order: { userId } },
      include: {
        items: true,
        order: { select: { id: true, orderNumber: true, status: true } },
        admin: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
  ]);

  const returnRefunds = await prisma.orderReturn.aggregate({
    where: { order: { userId, status: { in: PAID_STATUSES } } },
    _sum: { refundAmount: true },
  });
  const totalSpent = Math.max(0, num(spentAgg._sum.total) - num(returnRefunds._sum.refundAmount));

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
    returns: returns.map((row) => ({
      ...row,
      refundAmount: num(row.refundAmount),
      items: (row.items || []).map((item) => ({ ...item, unitPrice: num(item.unitPrice) })),
    })),
    ordersCount,
    totalSpent,
    stats: {
      ordersCount,
      totalSpent,
    },
  });
}

function confirmPermanentDelete(user, confirm) {
  const value = String(confirm || '').trim();
  if (!value) return false;
  if (value.toUpperCase() === 'DELETE') return true;
  if (user.email && value.toLowerCase() === String(user.email).toLowerCase()) return true;
  if (user.phone && value === String(user.phone)) return true;
  return false;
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

async function permanentDelete(id, confirm, adminId, req) {
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw ApiError.badRequest('Invalid customer id');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { ...USER_SAFE_SELECT, googleId: true },
  });
  if (!user) throw ApiError.notFound('Customer not found');
  if (user.status === USER_STATUS.DELETED) {
    throw ApiError.badRequest('This customer has already been permanently deleted');
  }
  if (!confirmPermanentDelete(user, confirm)) {
    throw ApiError.badRequest('Type the customer email or DELETE to confirm permanent deletion');
  }

  await prisma.$transaction(async (tx) => {
    const carts = await tx.cart.findMany({ where: { userId }, select: { id: true } });
    if (carts.length) {
      const cartIds = carts.map((c) => c.id);
      await tx.cartItem.deleteMany({ where: { cartId: { in: cartIds } } });
      await tx.cart.deleteMany({ where: { id: { in: cartIds } } });
    }
    const wishlists = await tx.wishlist.findMany({ where: { userId }, select: { id: true } });
    if (wishlists.length) {
      const wishlistIds = wishlists.map((w) => w.id);
      await tx.wishlistItem.deleteMany({ where: { wishlistId: { in: wishlistIds } } });
      await tx.wishlist.deleteMany({ where: { id: { in: wishlistIds } } });
    }
    await tx.address.deleteMany({ where: { userId } });
    await tx.activityLog.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { recipientType: 'user', recipientId: userId } });
    if (user.email) {
      await tx.newsletter.deleteMany({ where: { email: user.email } });
    }

    await tx.order.updateMany({
      where: { userId },
      data: {
        shipName: 'Deleted customer',
        shipPhone: '—',
        shipEmail: null,
        shipLine1: 'Deleted',
        shipLine2: null,
        shipCity: 'Deleted',
        shipState: 'Deleted',
        shipZip: '00000',
      },
    });

    await tx.user.update({
      where: { id: userId },
      data: {
        name: 'Deleted customer',
        email: null,
        phone: null,
        googleId: null,
        avatar: null,
        passwordHash: `deleted:${crypto.randomUUID()}`,
        refreshTokenHash: null,
        tokenVersion: { increment: 1 },
        otpCode: null,
        otpExpiry: null,
        resetPasswordToken: null,
        resetPasswordExpiry: null,
        gender: null,
        preferredSize: null,
        status: USER_STATUS.DELETED,
        isEmailVerified: false,
        isPhoneVerified: false,
        isVip: false,
        vipPendingDiscountPercent: 0,
        freeDeliveryCredits: 0,
        vipEarlyAccess: false,
      },
    });
  });

  await logAdminAction(adminId, 'permanent_delete', 'Customer', userId, user, { status: USER_STATUS.DELETED }, req);
  return { id: userId, _id: userId, mode: 'permanently_deleted' };
}

module.exports = { list, getById, archive, restore, permanentDelete, remove: archive };
