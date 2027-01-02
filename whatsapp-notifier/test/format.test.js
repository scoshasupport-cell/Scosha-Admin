import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOrderMessage } from '../src/format.js';
import { normalizeInternational, toPairingNumber } from '../src/phone.js';

test('formats a new-order WhatsApp message with USD totals and admin link', () => {
  const text = formatOrderMessage({
    id: 42,
    orderNumber: 'SCO-20270102-123456',
    shipName: 'Jane Doe',
    shipPhone: '+96170000000',
    shipLine1: 'Hamra Street',
    shipCity: 'Beirut',
    shipCountry: 'LB',
    items: [
      { name: 'Silk Dress', quantity: 2, color: 'Black', size: 'M', unitPrice: 40, lineTotal: 80 },
      { name: 'Scarf', quantity: 1, color: 'Ivory', unitPrice: 25, lineTotal: 25 },
    ],
    subtotal: 105,
    shippingCharge: 9,
    couponDiscount: 10,
    total: 104,
    paymentMethod: 'COD',
    notes: 'Leave at door',
  });

  assert.match(text, /New order #SCO-20270102-123456/);
  assert.match(text, /Jane Doe/);
  assert.match(text, /\+96170000000/);
  assert.match(text, /Hamra Street, Beirut, LB/);
  assert.match(text, /2 × Silk Dress \(Black \/ M\) — \$80\.00/);
  assert.match(text, /1 × Scarf \(Ivory\) — \$25\.00/);
  assert.match(text, /Subtotal: \$105\.00/);
  assert.match(text, /Delivery: \$9\.00/);
  assert.match(text, /Discount: −\$10\.00/);
  assert.match(text, /Total: \$104\.00/);
  assert.match(text, /Payment: COD/);
  assert.match(text, /Notes: Leave at door/);
  assert.match(text, /https:\/\/scosha\.shop\/admin\/orders\/42/);
});

test('normalizes international phone numbers', () => {
  assert.equal(normalizeInternational('+961 70 000 000'), '+96170000000');
  assert.equal(toPairingNumber('+15551234567'), '15551234567');
  assert.equal(normalizeInternational('123'), '');
});
