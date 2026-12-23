'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_ITEMS,
  MAX_ITEM_QUANTITY,
  normalizeCheckoutDraft,
  normalizeUid,
} = require('../src/checkout/draft-validation');

function makeDraft(overrides = {}) {
  return {
    paymentMethod: 'RAZORPAY',
    currency: 'INR',
    items: [{ productId: 'p1', skuId: 's1', quantity: 1 }],
    shippingAddress: {
      name: 'Test User',
      phone: '9876543210',
      street: '12 Main Street',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
    },
    notes: '',
    ...overrides,
  };
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'CheckoutError');
    assert.equal(error.code, code);
    assert.equal(error.status, 400);
    return true;
  });
}

test('valid draft normalizes whitespace, sorts items, and drops address metadata from the canonical draft', () => {
  const draft = makeDraft({
    paymentMethod: ' RAZORPAY ',
    currency: ' INR ',
    items: [
      { productId: ' p2 ', skuId: ' s2 ', quantity: 2 },
      { productId: 'p1', skuId: 's1', quantity: 1 },
    ],
    shippingAddress: {
      id: ' address-1 ',
      name: '  Test   User ',
      phone: ' +91 98765-43210 ',
      street: ' 12   Main  Street ',
      city: ' Chennai ',
      state: ' Tamil   Nadu ',
      pincode: ' 600001 ',
      isDefault: true,
      label: ' Home ',
    },
    notes: '  Leave at door  ',
  });

  const normalized = normalizeCheckoutDraft(draft);

  assert.deepEqual(normalized, {
    paymentMethod: 'RAZORPAY',
    currency: 'INR',
    items: [
      { productId: 'p1', skuId: 's1', quantity: 1 },
      { productId: 'p2', skuId: 's2', quantity: 2 },
    ],
    shippingAddress: {
      name: 'Test User',
      phone: '+91 98765-43210',
      street: '12 Main Street',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
      label: 'Home',
    },
    notes: 'Leave at door',
  });
  assert.equal(Object.isFrozen(normalized), true);
  assert.equal(Object.isFrozen(normalized.items), true);
  assert.equal(Object.isFrozen(normalized.items[0]), true);
  assert.equal(Object.isFrozen(normalized.shippingAddress), true);
});

test('optional notes and blank address label are normalized to stable omissions/defaults', () => {
  const draft = makeDraft({
    notes: undefined,
    shippingAddress: {
      ...makeDraft().shippingAddress,
      label: '   ',
      isDefault: false,
    },
  });
  delete draft.notes;

  const normalized = normalizeCheckoutDraft(draft);

  assert.equal(normalized.notes, '');
  assert.equal('label' in normalized.shippingAddress, false);
});

test('notes line endings are normalized consistently', () => {
  const normalized = normalizeCheckoutDraft(makeDraft({ notes: ' line 1\r\nline 2\rline 3 ' }));
  assert.equal(normalized.notes, 'line 1\nline 2\nline 3');
});

test('normalizeUid trims and rejects invalid values', () => {
  assert.equal(normalizeUid(' user-1 '), 'user-1');
  for (const uid of [undefined, null, '', '   ', 123, 'a'.repeat(129), 'bad\u0000uid']) {
    expectCode(() => normalizeUid(uid), 'INVALID_UID');
  }
});

test('draft shape and unknown-field validation rejects client-supplied totals and identity', () => {
  for (const draft of [null, undefined, [], 'draft', 42]) {
    expectCode(() => normalizeCheckoutDraft(draft), 'INVALID_DRAFT');
  }

  const forbidden = [
    ['price', 100],
    ['subtotal', 100],
    ['total', 100],
    ['deliveryCharge', 0],
    ['discount', 0],
    ['uid', 'spoofed-user'],
    ['userId', 'spoofed-user'],
  ];
  for (const [field, value] of forbidden) {
    const draft = { ...makeDraft(), [field]: value };
    expectCode(() => normalizeCheckoutDraft(draft), 'UNKNOWN_FIELD');
  }
});

test('payment method and currency validation rejects unsupported values', () => {
  for (const paymentMethod of [undefined, null, '', 'UPI', 'COD', 'cod', 'CASH', 1]) {
    expectCode(
      () => normalizeCheckoutDraft(makeDraft({ paymentMethod })),
      'INVALID_PAYMENT_METHOD'
    );
  }
  for (const currency of [undefined, null, '', 'USD', 'inr', 1]) {
    expectCode(() => normalizeCheckoutDraft(makeDraft({ currency })), 'INVALID_CURRENCY');
  }
});

test('items validation rejects empty, excessive, malformed, and duplicate entries', () => {
  expectCode(() => normalizeCheckoutDraft(makeDraft({ items: [] })), 'INVALID_ITEMS');
  expectCode(() => normalizeCheckoutDraft(makeDraft({ items: 'p1' })), 'INVALID_ITEMS');
  expectCode(
    () =>
      normalizeCheckoutDraft(
        makeDraft({
          items: Array.from({ length: MAX_ITEMS + 1 }, (_, index) => ({
            productId: `p${index}`,
            skuId: 's1',
            quantity: 1,
          })),
        })
      ),
    'TOO_MANY_ITEMS'
  );

  expectCode(() => normalizeCheckoutDraft(makeDraft({ items: [null] })), 'INVALID_ITEM');
  const sparseItems = [];
  sparseItems.length = 1;
  expectCode(() => normalizeCheckoutDraft(makeDraft({ items: sparseItems })), 'INVALID_ITEM');
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ items: [{ ...makeDraft().items[0], price: 100 }] })),
    'UNKNOWN_FIELD'
  );
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ items: [{ ...makeDraft().items[0], productId: '' }] })),
    'INVALID_PRODUCT_ID'
  );
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ items: [{ ...makeDraft().items[0], productId: 1 }] })),
    'INVALID_PRODUCT_ID'
  );
  for (const productId of ['../etc', ' products/p1 ', 'products\\p1']) {
    expectCode(
      () =>
        normalizeCheckoutDraft(
          makeDraft({ items: [{ ...makeDraft().items[0], productId }] })
        ),
      'INVALID_PRODUCT_ID'
    );
  }
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ items: [{ ...makeDraft().items[0], skuId: ' ' }] })),
    'INVALID_SKU_ID'
  );
  for (const skuId of ['../sku', 'skus/s1', 'skus\\s1']) {
    expectCode(
      () =>
        normalizeCheckoutDraft(
          makeDraft({ items: [{ ...makeDraft().items[0], skuId }] })
        ),
      'INVALID_SKU_ID'
    );
  }
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ items: [{ ...makeDraft().items[0], skuId: 1 }] })),
    'INVALID_SKU_ID'
  );
  expectCode(
    () =>
      normalizeCheckoutDraft(
        makeDraft({
          items: [
            { productId: 'p1', skuId: 's1', quantity: 1 },
            { productId: ' p1 ', skuId: ' s1 ', quantity: 2 },
          ],
        })
      ),
    'DUPLICATE_ITEM'
  );
});

test('quantity validation requires positive safe integers within the existing bound', () => {
  const invalidQuantities = [undefined, null, 0, -1, 1.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1];
  for (const quantity of invalidQuantities) {
    expectCode(
      () =>
        normalizeCheckoutDraft(
          makeDraft({ items: [{ productId: 'p1', skuId: 's1', quantity }] })
        ),
      'INVALID_QUANTITY'
    );
  }
  expectCode(
    () =>
      normalizeCheckoutDraft(
        makeDraft({
          items: [
            { productId: 'p1', skuId: 's1', quantity: MAX_ITEM_QUANTITY + 1 },
          ],
        })
      ),
    'QUANTITY_LIMIT_EXCEEDED'
  );

  assert.equal(
    normalizeCheckoutDraft(
      makeDraft({ items: [{ productId: 'p1', skuId: 's1', quantity: MAX_ITEM_QUANTITY }] })
    ).items[0].quantity,
    MAX_ITEM_QUANTITY
  );
});

test('shipping address validates required fields, phone, pincode, supported metadata, and unknown fields', () => {
  const valid = makeDraft().shippingAddress;

  expectCode(() => normalizeCheckoutDraft(makeDraft({ shippingAddress: null })), 'INVALID_ADDRESS');
  expectCode(() => normalizeCheckoutDraft(makeDraft({ shippingAddress: [] })), 'INVALID_ADDRESS');

  for (const field of ['name', 'phone', 'street', 'city', 'state', 'pincode']) {
    expectCode(
      () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, [field]: '' } })),
      'INVALID_ADDRESS'
    );
    expectCode(
      () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, [field]: 123 } })),
      'INVALID_ADDRESS'
    );
  }

  for (const phone of ['12345', 'abcdefghij', '+91 98765 43210 ext 1', '1'.repeat(16)]) {
    expectCode(
      () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, phone } })),
      'INVALID_ADDRESS'
    );
  }
  for (const pincode of ['60001', '6000011', '060001', '60000a']) {
    expectCode(
      () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, pincode } })),
      'INVALID_ADDRESS'
    );
  }

  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, total: 1 } })),
    'UNKNOWN_FIELD'
  );
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, label: 1 } })),
    'INVALID_ADDRESS'
  );
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, id: 1 } })),
    'INVALID_ADDRESS'
  );
  expectCode(
    () => normalizeCheckoutDraft(makeDraft({ shippingAddress: { ...valid, isDefault: 'yes' } })),
    'INVALID_ADDRESS'
  );
  expectCode(
    () =>
      normalizeCheckoutDraft(
        makeDraft({ shippingAddress: { ...valid, label: 'x'.repeat(51) } })
      ),
    'INVALID_ADDRESS'
  );
});

test('notes reject non-strings, excessive length, and control characters', () => {
  for (const notes of [123, [], {}, 'x'.repeat(501), 'bad\u0000notes', 'bad\u0007notes']) {
    expectCode(() => normalizeCheckoutDraft(makeDraft({ notes })), 'INVALID_NOTES');
  }
});
