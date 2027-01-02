function formatUsd(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function lineTotal(item) {
  if (item?.lineTotal != null) return Number(item.lineTotal);
  const unit = Number(item?.unitPrice ?? item?.price ?? 0);
  const qty = Number(item?.quantity || 0);
  return unit * qty;
}

function variantLabel(item) {
  const parts = [item?.color, item?.size].map((v) => String(v || '').trim()).filter(Boolean);
  return parts.length ? ` (${parts.join(' / ')})` : '';
}

function addressLine(order) {
  const addr = order?.shippingAddress || {};
  const city = addr.city || order?.shipCity || '';
  const line1 = addr.line1 || order?.shipLine1 || '';
  const line2 = addr.line2 || order?.shipLine2 || '';
  const country = addr.country || order?.shipCountry || '';
  return [line1, line2, city, country].map((v) => String(v || '').trim()).filter(Boolean).join(', ');
}

export function adminOrderUrl(order, adminBase = 'https://scosha.shop/admin') {
  const id = order?.id ?? order?._id;
  const base = String(adminBase || 'https://scosha.shop/admin').replace(/\/$/, '');
  return `${base}/orders/${id}`;
}

export function formatOrderMessage(order = {}, { adminBase } = {}) {
  const addr = order.shippingAddress || {};
  const name = addr.name || order.shipName || order.user?.name || 'Customer';
  const phone = addr.phone || order.shipPhone || order.user?.phone || '—';
  const items = Array.isArray(order.items) ? order.items : [];
  const itemLines = items.length
    ? items.map((item) => {
        const qty = Number(item.quantity || 0);
        return `• ${qty} × ${item.name || 'Item'}${variantLabel(item)} — ${formatUsd(lineTotal(item))}`;
      })
    : ['• (no items)'];

  const discount = Number(order.couponDiscount || 0);
  const lines = [
    `🛍️ New order #${order.orderNumber || order.id || ''}`,
    '',
    `👤 ${name}`,
    `📞 ${phone}`,
    `📍 ${addressLine(order) || '—'}`,
    '',
    'Items:',
    ...itemLines,
    '',
    `Subtotal: ${formatUsd(order.subtotal)}`,
    `Delivery: ${formatUsd(order.shippingCharge)}`,
    `Discount: ${discount ? `−${formatUsd(discount)}` : formatUsd(0)}`,
    `Total: ${formatUsd(order.total)}`,
    '',
    `Payment: ${order.paymentMethod || 'COD'}`,
  ];

  if (order.notes) {
    lines.push(`Notes: ${String(order.notes).trim()}`);
  }

  lines.push('', `Open in admin: ${adminOrderUrl(order, adminBase)}`);
  return lines.join('\n');
}

export function formatTestMessage() {
  return [
    '✅ SCOSHA WhatsApp alerts are working.',
    'This is a test message from the spare sender account.',
    `Sent at ${new Date().toISOString()}`,
  ].join('\n');
}
