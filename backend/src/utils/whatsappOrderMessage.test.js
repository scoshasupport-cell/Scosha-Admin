const test = require('node:test');
const assert = require('node:assert/strict');
const { formatOrderMessage } = require('./whatsappOrderMessage');

test('WhatsApp order message includes items, USD totals, and admin link', () => {
  const text = formatOrderMessage(
    {
      id: 9,
      orderNumber: 'SCO-20270102-654321',
      shippingAddress: {
        name: 'Samir',
        phone: '+96171111111',
        line1: 'Main Road',
        city: 'Tripoli',
        country: 'LB',
      },
      items: [{ name: 'Linen Shirt', quantity: 1, color: 'White', size: 'L', unitPrice: 55 }],
      subtotal: 55,
      shippingCharge: 0,
      couponDiscount: 0,
      total: 55,
      paymentMethod: 'COD',
    },
    { adminBase: 'https://scosha.shop/admin' }
  );

  assert.match(text, /New order #SCO-20270102-654321/);
  assert.match(text, /1 × Linen Shirt \(White \/ L\) — \$55\.00/);
  assert.match(text, /Total: \$55\.00/);
  assert.match(text, /https:\/\/scosha\.shop\/admin\/orders\/9/);
});
