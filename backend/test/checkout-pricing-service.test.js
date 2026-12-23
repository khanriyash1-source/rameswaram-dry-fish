'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createCheckoutPricingService,
} = require('../src/checkout/checkout-pricing-service');

function makeDraft(overrides = {}) {
  return {
    paymentMethod: 'RAZORPAY',
    currency: 'INR',
    items: [{ productId: 'p1', skuId: 'p1-100g', quantity: 1 }],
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

function makeProducts() {
  return [
    {
      id: 'p1',
      docId: 'p1',
      name: 'Nethili Karuvadu',
      images: ['nethili.jpg'],
      isEnabled: true,
      skus: [
        {
          id: 'p1-100g',
          weight: '100g',
          weightInGrams: 100,
          price: 6500,
          mrp: 6500,
          stock: 5,
          isAvailable: true,
        },
        {
          id: 'p1-250g',
          weight: '250g',
          weightInGrams: 250,
          price: 15000,
          mrp: 15000,
          stock: 2,
          isAvailable: true,
        },
      ],
    },
    {
      id: 'p2',
      docId: 'p2',
      name: 'Prawn',
      images: ['prawn.jpg'],
      isEnabled: true,
      skus: [
        {
          id: 'p2-100g',
          weight: '100g',
          weightInGrams: 100,
          price: 15000,
          mrp: 15000,
          stock: 10,
          isAvailable: true,
        },
      ],
    },
  ];
}

function createRepository(products, calls) {
  return {
    async getByIds(ids) {
      if (calls) calls.push([...ids]);
      const keySet = new Set(ids);
      return products.filter(
        (product) => keySet.has(product.id) || keySet.has(product.docId)
      );
    },
  };
}

function makeService(products = makeProducts(), calls) {
  return createCheckoutPricingService({
    productRepository: createRepository(products, calls),
  });
}

function expectRejection(promise, code, status, details) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.name, 'CheckoutError');
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    if (details !== undefined) assert.deepEqual(error.details, details);
    return true;
  });
}

test('service returns normalized draft, server pricing, immutable product snapshot, and draft hash', async () => {
  const service = makeService();
  const result = await service.priceDraft({
    uid: ' verified-user ',
    draft: makeDraft({
      items: [
        { productId: 'p1', skuId: 'p1-100g', quantity: 2 },
        { productId: 'p2', skuId: 'p2-100g', quantity: 1 },
      ],
    }),
  });

  assert.equal(result.uid, 'verified-user');
  assert.equal(result.draft.paymentMethod, 'RAZORPAY');
  assert.equal(result.draft.currency, 'INR');
  assert.match(result.draftHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.pricing, {
    currency: 'INR',
    items: [
      {
        productId: 'p1',
        skuId: 'p1-100g',
        productName: 'Nethili Karuvadu',
        productImage: 'nethili.jpg',
        weight: '100g',
        unitPrice: 6500,
        quantity: 2,
        lineTotal: 13000,
      },
      {
        productId: 'p2',
        skuId: 'p2-100g',
        productName: 'Prawn',
        productImage: 'prawn.jpg',
        weight: '100g',
        unitPrice: 15000,
        quantity: 1,
        lineTotal: 15000,
      },
    ],
    subtotal: 28000,
    deliveryCharge: 0,
    discount: 0,
    total: 28000,
  });
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.pricing), true);
});

test('service applies delivery charge below the free-delivery threshold using server prices', async () => {
  const service = makeService();
  const result = await service.priceDraft({
    uid: 'user-1',
    draft: makeDraft({
      items: [{ productId: 'p1', skuId: 'p1-100g', quantity: 2 }],
    }),
  });

  assert.equal(result.pricing.subtotal, 13000);
  assert.equal(result.pricing.deliveryCharge, 5000);
  assert.equal(result.pricing.total, 18000);
});

test('service resolves each unique product once, sorted by normalized draft order', async () => {
  const calls = [];
  const service = makeService(makeProducts(), calls);

  await service.priceDraft({
    uid: 'user-1',
    draft: makeDraft({
      items: [
        { productId: 'p2', skuId: 'p2-100g', quantity: 1 },
        { productId: 'p1', skuId: 'p1-100g', quantity: 1 },
        { productId: 'p1', skuId: 'p1-250g', quantity: 1 },
      ],
    }),
  });

  assert.deepEqual(calls, [['p1', 'p2']]);
});

test('item order does not affect pricing order or draft hash', async () => {
  const service = makeService();
  const first = await service.priceDraft({
    uid: 'user-1',
    draft: makeDraft({
      items: [
        { productId: 'p1', skuId: 'p1-100g', quantity: 1 },
        { productId: 'p2', skuId: 'p2-100g', quantity: 1 },
      ],
    }),
  });
  const second = await service.priceDraft({
    uid: 'user-1',
    draft: makeDraft({
      items: [
        { productId: 'p2', skuId: 'p2-100g', quantity: 1 },
        { productId: 'p1', skuId: 'p1-100g', quantity: 1 },
      ],
    }),
  });

  assert.deepEqual(first.pricing, second.pricing);
  assert.equal(first.draftHash, second.draftHash);
});

test('draft hash is separate from catalogue pricing and product display fields', async () => {
  const draft = makeDraft({
    items: [{ productId: 'p1', skuId: 'p1-100g', quantity: 1 }],
  });
  const baseProducts = makeProducts();
  const changedProducts = makeProducts();
  changedProducts[0].name = 'Renamed Product';
  changedProducts[0].skus[0].price = 9000;

  const base = await makeService(baseProducts).priceDraft({ uid: 'user-1', draft });
  const changed = await makeService(changedProducts).priceDraft({ uid: 'user-1', draft });

  assert.equal(base.draftHash, changed.draftHash);
  assert.equal(base.pricing.subtotal, 6500);
  assert.equal(changed.pricing.subtotal, 9000);
  assert.equal(changed.pricing.items[0].productName, 'Renamed Product');
});

test('service rejects client monetary and identity fields before reading the catalogue', async () => {
  const calls = [];
  const service = makeService(makeProducts(), calls);

  await expectRejection(
    service.priceDraft({
      uid: 'user-1',
      draft: makeDraft({
        items: [{ productId: 'p1', skuId: 'p1-100g', quantity: 1, price: 1 }],
      }),
    }),
    'UNKNOWN_FIELD',
    400
  );
  await expectRejection(
    service.priceDraft({ uid: 'user-1', draft: makeDraft({ total: 100 }) }),
    'UNKNOWN_FIELD',
    400
  );
  await expectRejection(
    service.priceDraft({ uid: 'user-1', draft: makeDraft({ uid: 'spoofed' }) }),
    'UNKNOWN_FIELD',
    400
  );
  await expectRejection(
    service.priceDraft({ uid: '', draft: makeDraft() }),
    'INVALID_UID',
    400
  );

  assert.deepEqual(calls, []);
});

test('service returns 404 for missing products and missing SKUs', async () => {
  const products = makeProducts();
  const service = makeService(products);

  for (const item of [
    { productId: 'missing', skuId: 'sku', quantity: 1 },
    { productId: 'p1', skuId: 'missing-sku', quantity: 1 },
  ]) {
    await expectRejection(
      service.priceDraft({ uid: 'user-1', draft: makeDraft({ items: [item] }) }),
      item.productId === 'missing' ? 'PRODUCT_NOT_FOUND' : 'SKU_NOT_FOUND',
      404
    );
  }
});

test('service rejects disabled products, unavailable SKUs, and insufficient stock', async () => {
  const disabled = makeProducts();
  disabled[0].isEnabled = false;
  await expectRejection(
    makeService(disabled).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'PRODUCT_UNAVAILABLE',
    409
  );

  const legacyDisabled = makeProducts();
  delete legacyDisabled[0].isEnabled;
  legacyDisabled[0].enabled = false;
  await expectRejection(
    makeService(legacyDisabled).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'PRODUCT_UNAVAILABLE',
    409
  );

  const legacyEnabled = makeProducts();
  delete legacyEnabled[0].isEnabled;
  legacyEnabled[0].enabled = true;
  const legacyResult = await makeService(legacyEnabled).priceDraft({
    uid: 'user-1',
    draft: makeDraft(),
  });
  assert.equal(legacyResult.pricing.subtotal, 6500);

  const defaultEnabled = makeProducts();
  delete defaultEnabled[0].isEnabled;
  const defaultResult = await makeService(defaultEnabled).priceDraft({
    uid: 'user-1',
    draft: makeDraft(),
  });
  assert.equal(defaultResult.pricing.subtotal, 6500);

  const unavailable = makeProducts();
  unavailable[0].skus[0].isAvailable = false;
  await expectRejection(
    makeService(unavailable).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'SKU_UNAVAILABLE',
    409
  );

  const missingAvailability = makeProducts();
  delete missingAvailability[0].skus[0].isAvailable;
  await expectRejection(
    makeService(missingAvailability).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'SKU_UNAVAILABLE',
    409
  );

  const lowStock = makeProducts();
  lowStock[0].skus[0].stock = 1;
  await expectRejection(
    makeService(lowStock).priceDraft({
      uid: 'user-1',
      draft: makeDraft({
        items: [{ productId: 'p1', skuId: 'p1-100g', quantity: 2 }],
      }),
    }),
    'INSUFFICIENT_STOCK',
    409,
    {
      productId: 'p1',
      skuId: 'p1-100g',
      requestedQuantity: 2,
      availableStock: 1,
    }
  );
});

test('service rejects malformed catalogue SKU data instead of selling at fallback prices', async () => {
  const invalidPrices = [undefined, null, 0, -1, 12.5, '6500', NaN, Infinity];
  for (const price of invalidPrices) {
    const products = makeProducts();
    products[0].skus[0].price = price;
    await expectRejection(
      makeService(products).priceDraft({ uid: 'user-1', draft: makeDraft() }),
      'INVALID_CATALOGUE_PRICE',
      409
    );
  }

  const invalidStocks = [undefined, -1, 1.5, '5', NaN, Infinity];
  for (const stock of invalidStocks) {
    const products = makeProducts();
    products[0].skus[0].stock = stock;
    await expectRejection(
      makeService(products).priceDraft({ uid: 'user-1', draft: makeDraft() }),
      'CATALOGUE_INVALID',
      409
    );
  }

  const missingSkus = makeProducts();
  delete missingSkus[0].skus;
  await expectRejection(
    makeService(missingSkus).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'CATALOGUE_INVALID',
    409
  );

  const duplicateSkus = makeProducts();
  duplicateSkus[0].skus.push({ ...duplicateSkus[0].skus[0] });
  await expectRejection(
    makeService(duplicateSkus).priceDraft({ uid: 'user-1', draft: makeDraft() }),
    'CATALOGUE_INVALID',
    409
  );
});

test('service rejects duplicate canonical items submitted through mixed product aliases', async () => {
  const products = [
    {
      id: 'field-p1',
      docId: 'p1',
      name: 'Product 1',
      isEnabled: true,
      skus: [
        {
          id: 'sku-1',
          weight: '100g',
          price: 6500,
          stock: 10,
          isAvailable: true,
        },
      ],
    },
  ];
  const service = makeService(products);

  await expectRejection(
    service.priceDraft({
      uid: 'user-1',
      draft: makeDraft({
        items: [
          { productId: 'p1', skuId: 'sku-1', quantity: 10 },
          { productId: 'field-p1', skuId: 'sku-1', quantity: 10 },
        ],
      }),
    }),
    'DUPLICATE_ITEM',
    400
  );
});

test('service rejects colliding product document-ID and id-field identifiers', async () => {
  const products = [
    {
      id: 'x',
      docId: 'p1',
      isEnabled: true,
      skus: [{ id: 'sku-a', price: 6500, stock: 5, isAvailable: true }],
    },
    {
      id: 'b',
      docId: 'x',
      isEnabled: true,
      skus: [{ id: 'sku-b', price: 6500, stock: 5, isAvailable: true }],
    },
  ];
  const service = makeService(products);

  await expectRejection(
    service.priceDraft({
      uid: 'user-1',
      draft: makeDraft({
        items: [{ productId: 'x', skuId: 'sku-a', quantity: 1 }],
      }),
    }),
    'CATALOGUE_INVALID',
    409
  );
});

test('service can resolve products by document ID and tolerates missing display metadata', async () => {
  const products = [
    {
      id: 'internal-id',
      docId: 'doc-1',
      skus: [
        {
          id: 'sku-1',
          price: 6500,
          stock: 1,
          isAvailable: true,
        },
      ],
    },
  ];
  const result = await makeService(products).priceDraft({
    uid: 'user-1',
    draft: makeDraft({
      items: [{ productId: 'doc-1', skuId: 'sku-1', quantity: 1 }],
    }),
  });

  assert.equal(result.pricing.items[0].productId, 'doc-1');
  assert.equal(result.pricing.items[0].productName, '');
  assert.equal(result.pricing.items[0].productImage, '');
  assert.equal(result.pricing.items[0].weight, '');
  assert.equal(result.pricing.items[0].lineTotal, 6500);
});

test('service constructor and repository result validation fail loudly', async () => {
  assert.throws(() => createCheckoutPricingService(), TypeError);
  assert.throws(
    () => createCheckoutPricingService({ productRepository: {} }),
    TypeError
  );

  const service = createCheckoutPricingService({
    productRepository: { getByIds: async () => ({}) },
  });
  await assert.rejects(
    () => service.priceDraft({ uid: 'user-1', draft: makeDraft() }),
    TypeError
  );
});
