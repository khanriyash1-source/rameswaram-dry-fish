'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDraftHashPayload,
  canonicalStringify,
  computeDraftHash,
  hashPayload,
} = require('../src/checkout/draft-hash');

function makeDraft(overrides = {}) {
  return {
    paymentMethod: 'COD',
    currency: 'INR',
    items: [
      { productId: 'p1', skuId: 's1', quantity: 1 },
      { productId: 'p2', skuId: 's2', quantity: 2 },
    ],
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
    return true;
  });
}

test('draft hash is a deterministic lowercase SHA-256 hex digest', () => {
  const hash = computeDraftHash({ uid: 'user-1', draft: makeDraft() });

  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, computeDraftHash({ uid: 'user-1', draft: makeDraft() }));
});

test('hash payload contains only the normalized logical draft fields and verified UID', () => {
  const payload = buildDraftHashPayload(' user-1 ', makeDraft({
    notes: '  Note  ',
    shippingAddress: {
      id: 'address-id',
      name: ' Test User ',
      phone: '9876543210',
      street: '12 Main Street',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
      isDefault: true,
      label: ' Home ',
    },
  }));

  assert.deepEqual(payload, {
    uid: 'user-1',
    paymentMethod: 'COD',
    currency: 'INR',
    items: [
      { productId: 'p1', skuId: 's1', quantity: 1 },
      { productId: 'p2', skuId: 's2', quantity: 2 },
    ],
    shippingAddress: {
      name: 'Test User',
      phone: '9876543210',
      street: '12 Main Street',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
      label: 'Home',
    },
    notes: 'Note',
  });
  assert.equal('price' in payload.items[0], false);
  assert.equal('subtotal' in payload, false);
  assert.equal('total' in payload, false);
});

test('hash is invariant to item order, whitespace, line endings, and address persistence metadata', () => {
  const baseline = computeDraftHash({ uid: 'user-1', draft: makeDraft() });
  const variant = computeDraftHash({
    uid: ' user-1 ',
    draft: makeDraft({
      paymentMethod: ' COD ',
      currency: ' INR ',
      items: [
        { productId: ' p2 ', skuId: ' s2 ', quantity: 2 },
        { productId: 'p1 ', skuId: 's1', quantity: 1 },
      ],
      shippingAddress: {
        id: 'address-1',
        name: '  Test   User ',
        phone: ' 9876543210 ',
        street: ' 12   Main Street ',
        city: ' Chennai ',
        state: ' Tamil   Nadu ',
        pincode: ' 600001 ',
        isDefault: true,
        label: ' ',
      },
      notes: '  ',
    }),
  });

  assert.equal(variant, baseline);
});

test('hash changes for every material draft field', () => {
  const baseline = computeDraftHash({ uid: 'user-1', draft: makeDraft() });
  const variants = [
    computeDraftHash({ uid: 'user-2', draft: makeDraft() }),
    computeDraftHash({ uid: 'user-1', draft: makeDraft({ paymentMethod: 'RAZORPAY' }) }),
    computeDraftHash({
      uid: 'user-1',
      draft: makeDraft({
        items: [
          { productId: 'p1', skuId: 's1', quantity: 2 },
          { productId: 'p2', skuId: 's2', quantity: 2 },
        ],
      }),
    }),
    computeDraftHash({
      uid: 'user-1',
      draft: makeDraft({
        items: [
          { productId: 'p1', skuId: 'different-sku', quantity: 1 },
          { productId: 'p2', skuId: 's2', quantity: 2 },
        ],
      }),
    }),
    computeDraftHash({
      uid: 'user-1',
      draft: makeDraft({
        items: [
          { productId: 'different-product', skuId: 's1', quantity: 1 },
          { productId: 'p2', skuId: 's2', quantity: 2 },
        ],
      }),
    }),
    computeDraftHash({
      uid: 'user-1',
      draft: makeDraft({
        shippingAddress: { ...makeDraft().shippingAddress, street: '13 Main Street' },
      }),
    }),
    computeDraftHash({
      uid: 'user-1',
      draft: makeDraft({
        shippingAddress: { ...makeDraft().shippingAddress, label: 'Work' },
      }),
    }),
    computeDraftHash({ uid: 'user-1', draft: makeDraft({ notes: 'Different note' }) }),
  ];

  for (const variant of variants) {
    assert.notEqual(variant, baseline);
  }
});

test('canonical serialization and hashPayload are independent of object property order', () => {
  const left = { b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } };
  const right = { a: { c: [3, { e: 5, f: 4 }], d: 2 }, b: 1 };

  assert.equal(canonicalStringify(left), canonicalStringify(right));
  assert.equal(hashPayload(left), hashPayload(right));
  assert.throws(() => canonicalStringify(NaN), TypeError);
});

test('draft hash validates uid and draft before hashing', () => {
  expectCode(() => computeDraftHash({ uid: '', draft: makeDraft() }), 'INVALID_UID');
  expectCode(() => computeDraftHash({ uid: 'user-1', draft: null }), 'INVALID_DRAFT');
  expectCode(
    () => computeDraftHash({ uid: 'user-1', draft: makeDraft({ total: 100 }) }),
    'UNKNOWN_FIELD'
  );
});
