/**
 * Lightweight mapping tests (no DB). Run:
 *   node src/services/meta/metaFeed.mapping.test.js
 */

const assert = require('assert');
const { META_FEED_COLUMNS } = require('./metaConstants');
const { rowsForProduct, absoluteImage, isProductEligible } = require('./metaFeed.service');

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    console.error(`✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

const origin = 'https://store.example.com';
const currency = 'USD';

const baseProduct = {
  id: 42,
  name: 'Linen Shirt',
  slug: 'linen-shirt',
  description: 'A <b>nice</b> shirt\nwith tabs\there',
  status: 'active',
  vipEarlyAccess: false,
  basePrice: 40,
  comparePrice: 50,
  images: ['https://res.cloudinary.com/demo/image/upload/shirt.jpg'],
  brand: { name: 'Scosha' },
  category: { name: 'Apparel' },
  subCategory: { name: 'Shirts' },
  variants: [
    {
      id: 7,
      sku: 'LINEN-RED-M',
      colorName: 'Red',
      size: 'M',
      price: 39,
      comparePrice: 49,
      stock: 5,
      status: 'active',
      images: ['https://res.cloudinary.com/demo/image/upload/shirt-red.jpg'],
    },
    {
      id: 8,
      sku: 'LINEN-BLUE-L',
      colorName: 'Blue',
      size: 'L',
      price: 39,
      comparePrice: null,
      stock: 0,
      status: 'active',
      images: [],
    },
  ],
};

test('rejects draft / vip products', () => {
  assert.strictEqual(isProductEligible({ ...baseProduct, status: 'draft' }), false);
  assert.strictEqual(isProductEligible({ ...baseProduct, vipEarlyAccess: true }), false);
  assert.strictEqual(isProductEligible(baseProduct), true);
});

test('absoluteImage requires https in production-like paths', () => {
  assert.ok(absoluteImage('https://cdn.example.com/a.jpg', origin));
  assert.strictEqual(absoluteImage('memory://local/x', origin), null);
  assert.strictEqual(absoluteImage('https://cdn.example.com/placeholder.jpg', origin), null);
});

test('variant rows use item_group_id and stable sku ids', () => {
  const rows = rowsForProduct(baseProduct, currency, origin);
  assert.ok(rows.length >= 1);
  const headerIndex = Object.fromEntries(META_FEED_COLUMNS.map((c, i) => [c, i]));
  const first = rows[0];
  assert.strictEqual(first[headerIndex.id], 'LINEN-RED-M');
  assert.strictEqual(first[headerIndex.item_group_id], '42');
  assert.strictEqual(first[headerIndex.color], 'Red');
  assert.strictEqual(first[headerIndex.size], 'M');
  assert.strictEqual(first[headerIndex.availability], 'in stock');
  assert.ok(first[headerIndex.price].includes('USD'));
  assert.ok(first[headerIndex.sale_price].includes('39.00'));
  assert.ok(!first[headerIndex.description].includes('\t'));
  assert.ok(!first[headerIndex.description].includes('<b>'));
  assert.strictEqual(first[headerIndex.link], 'https://store.example.com/product/linen-shirt');
});

test('out-of-stock variant still emitted when it has an image', () => {
  const product = {
    ...baseProduct,
    variants: [
      {
        id: 9,
        sku: 'LINEN-NAVY-S',
        colorName: 'Navy',
        size: 'S',
        price: 39,
        comparePrice: null,
        stock: 0,
        status: 'active',
        images: ['https://res.cloudinary.com/demo/image/upload/navy.jpg'],
      },
    ],
  };
  const rows = rowsForProduct(product, currency, origin);
  assert.strictEqual(rows.length, 1);
  const availabilityIdx = META_FEED_COLUMNS.indexOf('availability');
  assert.strictEqual(rows[0][availabilityIdx], 'out of stock');
});

test('inactive variants are skipped', () => {
  const product = {
    ...baseProduct,
    variants: [
      {
        ...baseProduct.variants[0],
        status: 'inactive',
      },
    ],
  };
  // Falls back to product-level row when no active variants
  const rows = rowsForProduct(product, currency, origin);
  assert.strictEqual(rows.length, 1);
  const idIdx = META_FEED_COLUMNS.indexOf('id');
  assert.strictEqual(rows[0][idIdx], 'p-42');
});

if (!process.exitCode) {
  console.log('\nAll meta feed mapping tests passed.');
}
