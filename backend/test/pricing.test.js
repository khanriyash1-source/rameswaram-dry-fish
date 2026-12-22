'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DELIVERY_CHARGE_PAISE,
  FREE_DELIVERY_MIN_PAISE,
  calculateDeliveryCharge,
  calculatePricing,
  multiplyPaise,
} = require('../src/checkout/pricing');

function line(unitPrice, quantity = 1, extra = {}) {
  return {
    productId: 'p1',
    skuId: 's1',
    productName: 'Product',
    productImage: 'image.jpg',
    weight: '100g',
    unitPrice,
    quantity,
    ...extra,
  };
}

function expectCode(fn, code, status) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'CheckoutError');
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return true;
  });
}

test('pricing applies the ₹200 free-delivery threshold and ₹50 delivery charge in paise', () => {
  assert.equal(FREE_DELIVERY_MIN_PAISE, 20000);
  assert.equal(DELIVERY_CHARGE_PAISE, 5000);

  const below = calculatePricing([line(19999)]);
  assert.equal(below.subtotal, 19999);
  assert.equal(below.deliveryCharge, 5000);
  assert.equal(below.discount, 0);
  assert.equal(below.total, 24999);
  assert.equal(below.currency, 'INR');

  const exact = calculatePricing([line(10000, 2)]);
  assert.equal(exact.subtotal, 20000);
  assert.equal(exact.deliveryCharge, 0);
  assert.equal(exact.total, 20000);

  const above = calculatePricing([line(25000)]);
  assert.equal(above.deliveryCharge, 0);
  assert.equal(above.total, 25000);
});

test('pricing computes server line totals and sums multiple items in integer paise', () => {
  const pricing = calculatePricing([
    line(6500, 2, { productId: 'p1', skuId: 's1' }),
    line(21000, 1, { productId: 'p2', skuId: 's2' }),
  ]);

  assert.deepEqual(
    pricing.items.map((item) => ({
      productId: item.productId,
      skuId: item.skuId,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
      productName: item.productName,
      productImage: item.productImage,
      weight: item.weight,
    })),
    [
      {
        productId: 'p1',
        skuId: 's1',
        unitPrice: 6500,
        quantity: 2,
        lineTotal: 13000,
        productName: 'Product',
        productImage: 'image.jpg',
        weight: '100g',
      },
      {
        productId: 'p2',
        skuId: 's2',
        unitPrice: 21000,
        quantity: 1,
        lineTotal: 21000,
        productName: 'Product',
        productImage: 'image.jpg',
        weight: '100g',
      },
    ]
  );
  assert.equal(pricing.subtotal, 34000);
  assert.equal(pricing.deliveryCharge, 0);
  assert.equal(pricing.discount, 0);
  assert.equal(pricing.total, 34000);
  assert.equal(Object.isFrozen(pricing), true);
  assert.equal(Object.isFrozen(pricing.items), true);
  assert.equal(Object.isFrozen(pricing.items[0]), true);
});

test('delivery charge calculation rejects malformed subtotals', () => {
  assert.equal(calculateDeliveryCharge(0), 5000);
  assert.equal(calculateDeliveryCharge(19999), 5000);
  assert.equal(calculateDeliveryCharge(20000), 0);

  for (const subtotal of [-1, 1.5, NaN, Infinity, '20000', Number.MAX_SAFE_INTEGER + 1]) {
    expectCode(() => calculateDeliveryCharge(subtotal), 'INVALID_SUBTOTAL', 400);
  }
});

test('pricing rejects missing, fractional, negative, zero, or non-numeric unit prices', () => {
  for (const unitPrice of [undefined, null, 0, -1, 1.5, '6500', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expectCode(() => calculatePricing([line(unitPrice)]), 'INVALID_CATALOGUE_PRICE', 409);
  }
});

test('pricing rejects invalid quantities and items', () => {
  assert.throws(() => calculatePricing([]), (error) => error.code === 'INVALID_ITEMS');
  assert.throws(() => calculatePricing('items'), (error) => error.code === 'INVALID_ITEMS');
  assert.throws(() => calculatePricing([null]), (error) => error.code === 'INVALID_ITEM');
  const sparseItems = [];
  sparseItems.length = 1;
  assert.throws(() => calculatePricing(sparseItems), (error) => error.code === 'INVALID_ITEM');

  for (const quantity of [undefined, null, 0, -1, 1.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expectCode(
      () => calculatePricing([{ ...line(6500), quantity }]),
      'INVALID_QUANTITY',
      400
    );
  }
});

test('pricing output excludes unexpected caller fields and validates the multiply helper', () => {
  const pricing = calculatePricing([
    {
      ...line(6500),
      unexpected: 'must not be echoed',
    },
  ]);

  assert.equal('unexpected' in pricing.items[0], false);
  assert.equal(multiplyPaise(6500, 2), 13000);
  expectCode(() => multiplyPaise(0, 1), 'INVALID_CATALOGUE_PRICE', 409);
  expectCode(() => multiplyPaise(1.5, 1), 'INVALID_CATALOGUE_PRICE', 409);
  expectCode(() => multiplyPaise(6500, 0), 'INVALID_QUANTITY', 400);
  expectCode(
    () => multiplyPaise(Number.MAX_SAFE_INTEGER, 2),
    'PRICING_OVERFLOW',
    409
  );
});

test('pricing rejects arithmetic overflow instead of losing integer precision', () => {
  expectCode(
    () => calculatePricing([line(Number.MAX_SAFE_INTEGER, 2)]),
    'PRICING_OVERFLOW',
    409
  );
  expectCode(
    () => calculatePricing([line(Number.MAX_SAFE_INTEGER, 1), line(1, 1)]),
    'PRICING_OVERFLOW',
    409
  );
});
