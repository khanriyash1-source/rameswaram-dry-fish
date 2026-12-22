'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCheckoutPricingService } = require('../src/checkout/checkout-pricing-service');
const { computeDraftHash } = require('../src/checkout/draft-hash');
const {
  createPaymentIntentRepository,
  PAYMENT_INTENT_COLLECTION,
} = require('../src/checkout/payment-intent-repository');
const {
  createPaymentIntentService,
  evaluateRecoveredOrders,
} = require('../src/checkout/payment-intent-service');
const { createFakeFirestore } = require('./payment-intent-fakes');

const NOW = 1_000_000;
const UID = 'user-1';
const ORDER_ID = '11111111-1111-4111-8111-111111111111';

function makeDraft(overrides = {}) {
  return {
    paymentMethod: 'RAZORPAY',
    currency: 'INR',
    items: [{ productId: 'p1', skuId: 'sku-1', quantity: 1 }],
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

function makePricingService(price = 6500) {
  const product = {
    id: 'p1',
    docId: 'p1',
    name: 'Nethili',
    images: ['nethili.jpg'],
    isEnabled: true,
    skus: [{ id: 'sku-1', weight: '100g', price, stock: 10, isAvailable: true }],
  };
  const base = createCheckoutPricingService({
    productRepository: {
      async getByIds(ids) {
        return ids.includes('p1') ? [product] : [];
      },
    },
  });
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    service: {
      async priceDraft(args) {
        calls += 1;
        return base.priceDraft(args);
      },
    },
  };
}

function makeGateway({ create, lookup } = {}) {
  const calls = { create: [], lookup: [] };
  return {
    calls,
    async createOrder(options) {
      calls.create.push(options);
      if (create) return create(options, calls.create.length);
      return {
        ok: true,
        order: {
          id: 'order_A',
          amount: options.amount,
          currency: options.currency,
          receipt: options.receipt,
          status: 'created',
          created_at: Math.floor(NOW / 1000),
        },
      };
    },
    async findOrdersByReceipt(options) {
      calls.lookup.push(options);
      if (lookup) return lookup(options, calls.lookup.length);
      return { ok: true, orders: [] };
    },
  };
}

function makeService({
  gateway = makeGateway(),
  pricing = makePricingService(),
  firestore = createFakeFirestore(),
  clock = { value: NOW },
  tokenFactory,
  config,
  repository,
} = {}) {
  const baseRepository = repository || createPaymentIntentRepository({ firestore });
  let tokenIndex = 0;
  const service = createPaymentIntentService({
    pricingService: pricing.service,
    intentRepository: baseRepository,
    razorpayGateway: gateway,
    razorpayKeyId: 'rzp_test_public',
    now: () => clock.value,
    leaseTokenFactory: tokenFactory || (() => `lease-${++tokenIndex}`),
    config,
  });
  return { service, gateway, pricing, firestore, clock };
}

function makeIntent(overrides = {}) {
  const draft = makeDraft();
  return {
    uid: UID,
    orderId: ORDER_ID,
    draftHash: computeDraftHash({ uid: UID, draft }),
    receipt: `rdf_${ORDER_ID}`,
    paymentMethod: 'RAZORPAY',
    snapshot: {
      items: [],
      shippingAddress: draft.shippingAddress,
      notes: '',
      subtotal: 6500,
      deliveryCharge: 5000,
      discount: 0,
      total: 11500,
      currency: 'INR',
    },
    orderNumber: `RDF-${ORDER_ID}`,
    status: 'CREATING',
    razorpayOrderId: null,
    createLeaseToken: 'lease-seed',
    createLeaseExpiresAt: NOW + 30000,
    createRequestStarted: false,
    createAttempts: 0,
    createUncertainSince: null,
    lookupAttempts: 0,
    lastLookupAt: null,
    createdAt: new Date(NOW).toISOString(),
    createdAtEpochSeconds: Math.floor(NOW / 1000),
    updatedAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function seedIntent(firestore, overrides = {}) {
  const intent = makeIntent(overrides);
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, intent);
  return intent;
}

function matchingOrder(intent, overrides = {}) {
  return {
    id: 'order_A',
    amount: intent.snapshot.total,
    currency: 'INR',
    receipt: intent.receipt,
    notes: { orderId: intent.orderId, uid: intent.uid },
    status: 'created',
    created_at: intent.createdAtEpochSeconds,
    ...overrides,
  };
}

function body(draft = makeDraft()) {
  return { orderId: ORDER_ID, draft };
}

async function expectCheckoutError(promise, code, status) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.name, 'CheckoutError');
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return true;
  });
}

function stored(firestore) {
  return firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
}

test('new intent is durably CREATING with createRequestStarted before Razorpay create', async () => {
  const firestore = createFakeFirestore();
  const gateway = makeGateway({
    create: async (options) => {
      const intent = stored(firestore);
      assert.equal(intent.status, 'CREATING');
      assert.equal(intent.createRequestStarted, true);
      assert.equal(intent.createAttempts, 1);
      return {
        ok: true,
        order: {
          id: 'order_A',
          amount: options.amount,
          currency: options.currency,
          receipt: options.receipt,
        },
      };
    },
  });
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'payment_init');
  assert.deepEqual(result.data, {
    orderId: ORDER_ID,
    razorpayOrderId: 'order_A',
    amount: 11500,
    currency: 'INR',
    keyId: 'rzp_test_public',
  });
  assert.equal(gateway.calls.create.length, 1);
  const intent = stored(firestore);
  assert.equal(intent.status, 'CREATED');
  assert.equal(intent.razorpayOrderId, 'order_A');
  assert.equal(intent.receipt, `rdf_${ORDER_ID}`);
  assert.equal(intent.orderNumber, `RDF-${ORDER_ID}`);
  assert.equal(intent.snapshot.total, 11500);
  assert.equal(intent.createLeaseToken, null);
});

test('Razorpay receives exact server amount, INR, receipt, and owner notes', async () => {
  const gateway = makeGateway();
  const { service } = makeService({ gateway });

  await service.createPayment({ uid: UID, body: body() });

  assert.deepEqual(gateway.calls.create[0], {
    amount: 11500,
    currency: 'INR',
    receipt: `rdf_${ORDER_ID}`,
    notes: { orderId: ORDER_ID, uid: UID },
  });
});

test('client monetary fields and client UID cannot influence the payment intent', async () => {
  const gateway = makeGateway();
  const { service } = makeService({ gateway });

  await expectCheckoutError(
    service.createPayment({
      uid: UID,
      body: { ...body(), uid: 'spoofed' },
    }),
    'UNKNOWN_FIELD',
    400
  );
  await expectCheckoutError(
    service.createPayment({
      uid: UID,
      body: body(makeDraft({ total: 1 })),
    }),
    'UNKNOWN_FIELD',
    400
  );
  await expectCheckoutError(
    service.createPayment({
      uid: UID,
      body: body(makeDraft({
        items: [{ productId: 'p1', skuId: 'sku-1', quantity: 1, price: 1 }],
      })),
    }),
    'UNKNOWN_FIELD',
    400
  );
  assert.equal(gateway.calls.create.length, 0);
});

test('COD is rejected by the Razorpay-only endpoint', async () => {
  const gateway = makeGateway();
  const pricing = makePricingService();
  const { service } = makeService({ gateway, pricing });

  await expectCheckoutError(
    service.createPayment({ uid: UID, body: body(makeDraft({ paymentMethod: 'COD' })) }),
    'UNSUPPORTED_PAYMENT_METHOD',
    400
  );
  assert.equal(pricing.calls, 0);
  assert.equal(gateway.calls.create.length, 0);
});

test('same order ID, UID, and draft return the stored result without repricing or recreating', async () => {
  const pricing = makePricingService();
  const gateway = makeGateway();
  const { service, firestore } = makeService({ pricing, gateway });

  const first = await service.createPayment({ uid: UID, body: body() });
  const before = stored(firestore);
  const second = await service.createPayment({ uid: UID, body: body() });
  const after = stored(firestore);

  assert.deepEqual(second, first);
  assert.equal(gateway.calls.create.length, 1);
  assert.equal(pricing.calls, 1);
  assert.deepEqual(after.snapshot, before.snapshot);
  assert.equal(after.orderNumber, before.orderNumber);
});

test('same order ID with a different UID or draft hash conflicts without Razorpay', async () => {
  const gateway = makeGateway();
  const { service } = makeService({ gateway });
  await service.createPayment({ uid: UID, body: body() });

  await expectCheckoutError(
    service.createPayment({ uid: 'other-user', body: body() }),
    'ORDER_ID_CONFLICT',
    409
  );
  await expectCheckoutError(
    service.createPayment({
      uid: UID,
      body: body(makeDraft({ items: [{ productId: 'p1', skuId: 'sku-1', quantity: 2 }] })),
    }),
    'ORDER_ID_CONFLICT',
    409
  );
  assert.equal(gateway.calls.create.length, 1);
});

test('conflicting Razorpay order ID reconciles without replacing the stored order ID', async () => {
  const firestore = createFakeFirestore();
  const gateway = makeGateway({
    create: async (options) => ({
      ok: true,
      order: {
        id: 'order_B',
        amount: options.amount,
        currency: options.currency,
        receipt: options.receipt,
        notes: options.notes,
      },
    }),
  });
  const baseRepository = createPaymentIntentRepository({ firestore });
  const repository = {
    ...baseRepository,
    async recordCreated(args) {
      firestore.updateDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, {
        status: 'CREATED',
        razorpayOrderId: 'order_A',
        razorpayOrder: { id: 'order_A' },
        createLeaseToken: null,
        createLeaseExpiresAt: null,
      });
      return baseRepository.recordCreated(args);
    },
  };
  const { service } = makeService({ firestore, gateway, repository });

  await expectCheckoutError(
    service.createPayment({ uid: UID, body: body() }),
    'PAYMENT_RECONCILIATION',
    409
  );

  const intent = stored(firestore);
  assert.equal(intent.status, 'RECONCILIATION');
  assert.equal(intent.razorpayOrderId, 'order_A');
  assert.equal(intent.razorpayOrderId === 'order_B', false);
  assert.equal(JSON.stringify(intent).includes('order_B'), false);
  assert.equal(intent.reconciliationReason, 'RAZORPAY_ORDER_ID_CONFLICT');
});

test('existing CREATED intent returns stored payment init without another create', async () => {
  const gateway = makeGateway();
  const { service, firestore } = makeService({ gateway });
  await service.createPayment({ uid: UID, body: body() });
  const before = stored(firestore);

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.data.razorpayOrderId, 'order_A');
  assert.equal(result.data.amount, 11500);
  assert.equal(gateway.calls.create.length, 1);
  assert.deepEqual(stored(firestore), before);
});

test('FINALIZED, FAILED, and RECONCILIATION states are terminal', async () => {
  const finalized = makeService();
  await finalized.service.createPayment({ uid: UID, body: body() });
  finalized.firestore.updateDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, { status: 'FINALIZED' });
  assert.deepEqual(
    await finalized.service.createPayment({ uid: UID, body: body() }),
    { type: 'finalized', orderId: ORDER_ID }
  );

  for (const status of ['FAILED', 'RECONCILIATION']) {
    const { service, firestore } = makeService();
    await service.createPayment({ uid: UID, body: body() });
    firestore.updateDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, { status });
    await expectCheckoutError(
      service.createPayment({ uid: UID, body: body() }),
      status === 'FAILED' ? 'INTENT_FAILED' : 'PAYMENT_RECONCILIATION',
      409
    );
  }
});

test('active lease returns retryable INTENT_CREATING without Razorpay', async () => {
  const firestore = createFakeFirestore();
  seedIntent(firestore);
  const gateway = makeGateway();
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'creating');
  assert.equal(result.retryAfterMs, 30000);
  assert.equal(gateway.calls.create.length, 0);
});

test('expired lease with no started request allows exactly one initial create', async () => {
  const firestore = createFakeFirestore();
  seedIntent(firestore, { createLeaseExpiresAt: NOW - 1 });
  const gateway = makeGateway();
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'payment_init');
  assert.equal(gateway.calls.create.length, 1);
  assert.equal(stored(firestore).status, 'CREATED');
});

test('expired lease with createRequestStarted performs recovery only', async () => {
  const firestore = createFakeFirestore();
  const intent = seedIntent(firestore, {
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
    createAttempts: 1,
  });
  const gateway = makeGateway({
    lookup: async () => ({ ok: true, orders: [matchingOrder(intent)] }),
  });
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'payment_init');
  assert.equal(result.data.razorpayOrderId, 'order_A');
  assert.equal(gateway.calls.create.length, 0);
  assert.equal(gateway.calls.lookup.length, 1);
});

test('two concurrent requests produce exactly one Razorpay create call', async () => {
  const gateway = makeGateway({
    create: async (options) => {
      await new Promise((resolve) => setImmediate(resolve));
      return {
        ok: true,
        order: { id: 'order_A', amount: options.amount, currency: 'INR', receipt: options.receipt },
      };
    },
  });
  const { service } = makeService({ gateway });

  const results = await Promise.all([
    service.createPayment({ uid: UID, body: body() }),
    service.createPayment({ uid: UID, body: body() }),
  ]);

  assert.equal(gateway.calls.create.length, 1);
  assert.equal(results.filter((result) => result.type === 'payment_init').length, 1);
  assert.equal(results.filter((result) => result.type === 'creating').length, 1);
});

test('timeout and 5xx leave the intent CREATING and never create twice', async () => {
  for (const createResult of [
    { ok: false, classification: 'uncertain', code: 'ECONNABORTED', statusCode: null },
    { ok: false, classification: 'uncertain', code: 'SERVER_ERROR', statusCode: 503 },
  ]) {
    const firestore = createFakeFirestore();
    const gateway = makeGateway({ create: async () => createResult });
    const { service } = makeService({ firestore, gateway });

    const first = await service.createPayment({ uid: UID, body: body() });
    assert.equal(first.type, 'pending');
    assert.equal(stored(firestore).status, 'CREATING');
    assert.equal(stored(firestore).createRequestStarted, true);

    gateway.findOrdersByReceipt = async () => ({ ok: true, orders: [] });
    const second = await service.createPayment({ uid: UID, body: body() });
    assert.equal(second.type, 'creating');
    assert.equal(gateway.calls.create.length, 1);
  }
});

test('definitive structured 4xx rejection transitions to FAILED', async () => {
  const gateway = makeGateway({
    create: async () => ({
      ok: false,
      classification: 'definitive',
      code: 'BAD_REQUEST_ERROR',
      statusCode: 400,
    }),
  });
  const { service, firestore } = makeService({ gateway });

  await expectCheckoutError(
    service.createPayment({ uid: UID, body: body() }),
    'INTENT_FAILED',
    409
  );
  assert.equal(stored(firestore).status, 'FAILED');
  assert.equal(gateway.calls.create.length, 1);
});

test('ambiguous 4xx is not misclassified as definitive failure', async () => {
  const gateway = makeGateway({
    create: async () => ({
      ok: false,
      classification: 'uncertain',
      code: 'RATE_LIMITED',
      statusCode: 429,
    }),
  });
  const { service, firestore } = makeService({ gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'pending');
  assert.equal(stored(firestore).status, 'CREATING');
});

test('timeout followed by one matching lookup adopts the existing order', async () => {
  const firestore = createFakeFirestore();
  const gateway = makeGateway({
    create: async () => ({ ok: false, classification: 'uncertain', code: 'TIMEOUT', statusCode: null }),
  });
  const { service } = makeService({ firestore, gateway });
  await service.createPayment({ uid: UID, body: body() });
  const intent = stored(firestore);
  gateway.findOrdersByReceipt = async () => ({ ok: true, orders: [matchingOrder(intent)] });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'payment_init');
  assert.equal(result.data.razorpayOrderId, 'order_A');
  assert.equal(gateway.calls.create.length, 1);
  assert.equal(stored(firestore).status, 'CREATED');
});

test('recovery rejects receipt, order ID, UID, amount, or currency mismatches', () => {
  const intent = makeIntent();
  const base = matchingOrder(intent);
  const variants = [
    { receipt: 'other' },
    { notes: { orderId: 'other', uid: UID } },
    { notes: { orderId: ORDER_ID, uid: 'other' } },
    { amount: 1 },
    { amount: '11500' },
    { currency: 'USD' },
  ];
  for (const overrides of variants) {
    assert.deepEqual(
      evaluateRecoveredOrders([{ ...base, ...overrides }], intent),
      { outcome: 'mismatch' }
    );
  }
  assert.deepEqual(
    evaluateRecoveredOrders([base, { ...base, id: 'order_B' }], intent),
    { outcome: 'multiple' }
  );
});

test('multiple matching orders reconcile and never select one arbitrarily', async () => {
  const firestore = createFakeFirestore();
  const intent = seedIntent(firestore, {
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
  });
  const gateway = makeGateway({
    lookup: async () => ({
      ok: true,
      orders: [matchingOrder(intent), matchingOrder(intent, { id: 'order_B' })],
    }),
  });
  const { service } = makeService({ firestore, gateway });

  await expectCheckoutError(
    service.createPayment({ uid: UID, body: body() }),
    'PAYMENT_RECONCILIATION',
    409
  );
  assert.equal(stored(firestore).status, 'RECONCILIATION');
  assert.equal(stored(firestore).reconciliationReason, 'MULTIPLE_MATCHING_ORDERS');
  assert.equal(gateway.calls.create.length, 0);
});

test('complete zero-result lookup stays CREATING before exhaustion', async () => {
  const firestore = createFakeFirestore();
  const gateway = makeGateway({
    create: async () => ({ ok: false, classification: 'uncertain', code: 'TIMEOUT', statusCode: null }),
    lookup: async () => ({ ok: true, orders: [] }),
  });
  const { service } = makeService({ firestore, gateway });
  await service.createPayment({ uid: UID, body: body() });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'creating');
  assert.equal(stored(firestore).status, 'CREATING');
  assert.equal(stored(firestore).lookupAttempts, 1);
  assert.equal(gateway.calls.create.length, 1);
});

test('complete zero-result lookups reconcile after all bounded rounds without a second create', async () => {
  const firestore = createFakeFirestore();
  const clock = { value: NOW };
  const gateway = makeGateway({
    create: async () => ({ ok: false, classification: 'uncertain', code: 'TIMEOUT', statusCode: null }),
    lookup: async () => ({ ok: true, orders: [] }),
  });
  const { service } = makeService({ firestore, gateway, clock });
  await service.createPayment({ uid: UID, body: body() });

  let lastResult;
  for (let round = 0; round < 5; round += 1) {
    clock.value += 15000;
    try {
      lastResult = await service.createPayment({ uid: UID, body: body() });
    } catch (error) {
      assert.equal(error.code, 'PAYMENT_RECONCILIATION');
      lastResult = null;
    }
  }

  assert.equal(lastResult, null);
  assert.equal(stored(firestore).status, 'RECONCILIATION');
  assert.equal(stored(firestore).reconciliationReason, 'CREATING_OUTCOME_UNKNOWN');
  assert.equal(gateway.calls.create.length, 1);
  assert.equal(gateway.calls.lookup.length, 5);
});

test('transient or incomplete lookup failure stays CREATING and retryable', async () => {
  for (const code of ['LOOKUP_FAILED', 'LOOKUP_PAGINATION_LIMIT']) {
    const firestore = createFakeFirestore();
    const gateway = makeGateway({
      create: async () => ({ ok: false, classification: 'uncertain', code: 'TIMEOUT', statusCode: null }),
      lookup: async () => ({ ok: false, code }),
    });
    const { service } = makeService({ firestore, gateway });
    await service.createPayment({ uid: UID, body: body() });

    const result = await service.createPayment({ uid: UID, body: body() });

    assert.equal(result.type, 'pending');
    assert.equal(stored(firestore).status, 'CREATING');
    assert.equal(stored(firestore).lastLookupError.code, code);
    assert.equal(gateway.calls.create.length, 1);
  }
});

test('crash after Razorpay success but before persistence can be recovered by lookup', async () => {
  const firestore = createFakeFirestore();
  const gateway = makeGateway();
  const baseRepository = createPaymentIntentRepository({ firestore });
  let failOnce = true;
  const repository = {
    ...baseRepository,
    async recordCreated(args) {
      if (failOnce) {
        failOnce = false;
        throw new Error('simulated persistence failure');
      }
      return baseRepository.recordCreated(args);
    },
  };
  const clock = { value: NOW };
  const { service } = makeService({ firestore, gateway, repository, clock });

  await assert.rejects(service.createPayment({ uid: UID, body: body() }));
  const intent = stored(firestore);
  assert.equal(intent.status, 'CREATING');
  assert.equal(intent.createRequestStarted, true);

  clock.value += 31000;
  gateway.findOrdersByReceipt = async () => ({ ok: true, orders: [matchingOrder(intent)] });
  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'payment_init');
  assert.equal(result.data.razorpayOrderId, 'order_A');
  assert.equal(gateway.calls.create.length, 1);
});

test('a started-but-unconfirmed intent never sends a second blind create', async () => {
  const firestore = createFakeFirestore();
  const intent = seedIntent(firestore, {
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
    createAttempts: 1,
  });
  const gateway = makeGateway({
    lookup: async () => ({ ok: true, orders: [] }),
  });
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });

  assert.equal(result.type, 'creating');
  assert.equal(gateway.calls.create.length, 0);
  assert.equal(stored(firestore).status, 'CREATING');
});

test('stored snapshot and order number do not change across retries', async () => {
  const pricing = makePricingService(6500);
  const gateway = makeGateway();
  const { service, firestore } = makeService({ pricing, gateway });
  await service.createPayment({ uid: UID, body: body() });
  const before = stored(firestore);
  pricing.service.priceDraft = async () => {
    throw new Error('pricing must not run for an existing intent');
  };

  await service.createPayment({ uid: UID, body: body() });

  const after = stored(firestore);
  assert.deepEqual(after.snapshot, before.snapshot);
  assert.equal(after.orderNumber, before.orderNumber);
  assert.equal(gateway.calls.create.length, 1);
});

test('Razorpay is never called from inside a Firestore transaction callback', async () => {
  const firestore = createFakeFirestore();
  let inTransaction = false;
  const originalRunTransaction = firestore.runTransaction.bind(firestore);
  firestore.runTransaction = async (callback) => originalRunTransaction(async (transaction) => {
    inTransaction = true;
    try {
      return await callback(transaction);
    } finally {
      inTransaction = false;
    }
  });
  const gateway = makeGateway({
    create: async (options) => {
      assert.equal(inTransaction, false);
      return {
        ok: true,
        order: { id: 'order_A', amount: options.amount, currency: 'INR', receipt: options.receipt },
      };
    },
  });
  const { service } = makeService({ firestore, gateway });

  const result = await service.createPayment({ uid: UID, body: body() });
  assert.equal(result.type, 'payment_init');
});
