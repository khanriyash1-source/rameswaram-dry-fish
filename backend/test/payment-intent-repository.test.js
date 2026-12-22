'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PAYMENT_INTENT_COLLECTION,
  PAYMENT_INTENT_STATUSES,
  createPaymentIntentRepository,
} = require('../src/checkout/payment-intent-repository');
const { createFakeFirestore } = require('./payment-intent-fakes');

const NOW = 1_000_000;
const LEASE = 30_000;
const UID = 'user-1';
const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const HASH = 'a'.repeat(64);

function makeIntent(overrides = {}) {
  return {
    uid: UID,
    orderId: ORDER_ID,
    draftHash: HASH,
    receipt: `rdf_${ORDER_ID}`,
    paymentMethod: 'RAZORPAY',
    snapshot: {
      items: [],
      shippingAddress: { name: 'Test' },
      notes: '',
      subtotal: 6500,
      deliveryCharge: 5000,
      discount: 0,
      total: 11500,
      currency: 'INR',
    },
    orderNumber: `RDF-${ORDER_ID}`,
    status: PAYMENT_INTENT_STATUSES.CREATING,
    razorpayOrderId: null,
    createLeaseToken: 'lease-1',
    createLeaseExpiresAt: NOW + LEASE,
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

function makeRepository() {
  const firestore = createFakeFirestore();
  const repository = createPaymentIntentRepository({ firestore });
  return { firestore, repository };
}

function claim(repository, overrides = {}) {
  return repository.claimCreate({
    orderId: ORDER_ID,
    uid: UID,
    draftHash: HASH,
    candidate: makeIntent(),
    nowMs: NOW,
    leaseDurationMs: LEASE,
    maxLookupRounds: 5,
    ...overrides,
  });
}

test('new intent is written as CREATING with a lease', async () => {
  const { firestore, repository } = makeRepository();
  const result = await claim(repository);

  assert.equal(result.type, 'create');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.status, 'CREATING');
  assert.equal(stored.createLeaseToken, 'lease-1');
  assert.equal(stored.createRequestStarted, false);
  assert.equal(stored.snapshot.total, 11500);
  assert.equal(stored.receipt, `rdf_${ORDER_ID}`);
  assert.equal(stored.orderNumber, `RDF-${ORDER_ID}`);
});

test('existing intent conflicts on different UID or draft hash', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent());

  assert.equal((await claim(repository, { uid: 'other' })).type, 'conflict');
  assert.equal((await claim(repository, { draftHash: 'b'.repeat(64) })).type, 'conflict');
});

test('existing terminal states return their required decisions', async () => {
  const cases = [
    ['CREATED', 'created'],
    ['FINALIZED', 'finalized'],
    ['FAILED', 'failed'],
    ['RECONCILIATION', 'reconciliation'],
  ];
  for (const [status, expected] of cases) {
    const { firestore, repository } = makeRepository();
    firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({ status }));
    assert.equal((await claim(repository)).type, expected, status);
  }
});

test('active lease returns retry without writing', async () => {
  const { firestore, repository } = makeRepository();
  const intent = makeIntent();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, intent);

  const result = await claim(repository);
  assert.equal(result.type, 'lease_active');
  assert.equal(result.retryAfterMs, LEASE);
  assert.deepEqual(firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID), intent);
});

test('expired unstarted lease acquires a new lease and permits first create', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createLeaseExpiresAt: NOW - 1,
  }));

  const result = await claim(repository);
  assert.equal(result.type, 'create');
  assert.equal(result.leaseToken, 'lease-1');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.createRequestStarted, false);
  assert.equal(stored.createLeaseExpiresAt, NOW + LEASE);
});

test('expired started lease enters recovery rather than creating again', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
  }));

  const result = await claim(repository);
  assert.equal(result.type, 'recovery');
  assert.equal(result.leaseToken, 'lease-1');
});

test('future lookup time returns retry without a lease write', async () => {
  const { firestore, repository } = makeRepository();
  const intent = makeIntent({
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
    nextLookupAt: NOW + 12_000,
  });
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, intent);

  const result = await claim(repository);
  assert.equal(result.type, 'retry');
  assert.equal(result.retryAfterMs, 12_000);
  assert.deepEqual(firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID), intent);
});

test('exhausted lookup rounds reconcile instead of creating again', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createLeaseExpiresAt: NOW - 1,
    createRequestStarted: true,
    lookupAttempts: 5,
  }));

  const result = await claim(repository);
  assert.equal(result.type, 'reconciliation');
  assert.equal(
    firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID).reconciliationReason,
    'CREATING_OUTCOME_UNKNOWN'
  );
});

test('markCreateStarted increments attempts and durably starts the request', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent());

  const result = await repository.markCreateStarted({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    nowMs: NOW,
    leaseDurationMs: LEASE,
  });

  assert.equal(result.type, 'started');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.createRequestStarted, true);
  assert.equal(stored.createAttempts, 1);
  assert.equal(stored.createLeaseExpiresAt, NOW + LEASE);
});

test('markCreateStarted rejects a stale lease token', async () => {
  const { firestore, repository } = makeRepository();
  const intent = makeIntent();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, intent);

  const result = await repository.markCreateStarted({
    orderId: ORDER_ID,
    leaseToken: 'stale',
    nowMs: NOW,
    leaseDurationMs: LEASE,
  });

  assert.equal(result.type, 'lease_lost');
  assert.deepEqual(firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID), intent);
});

test('recordCreated persists CREATED once and reconciles a different order ID without overwriting it', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createRequestStarted: true,
  }));

  const first = await repository.recordCreated({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    razorpayOrderId: 'order_A',
    razorpayOrder: { id: 'order_A' },
    nowIso: new Date(NOW).toISOString(),
  });
  assert.equal(first.type, 'created');
  assert.equal(
    firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID).razorpayOrderId,
    'order_A'
  );

  const same = await repository.recordCreated({
    orderId: ORDER_ID,
    leaseToken: 'stale',
    razorpayOrderId: 'order_A',
    nowIso: new Date(NOW).toISOString(),
  });
  assert.equal(same.type, 'created');

  const different = await repository.recordCreated({
    orderId: ORDER_ID,
    leaseToken: 'stale',
    razorpayOrderId: 'order_B',
    nowIso: new Date(NOW).toISOString(),
  });
  assert.equal(different.type, 'reconciliation');
  const reconciled = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(reconciled.status, 'RECONCILIATION');
  assert.equal(reconciled.razorpayOrderId, 'order_A');
  assert.notEqual(reconciled.razorpayOrderId, 'order_B');
  assert.equal(JSON.stringify(reconciled).includes('order_B'), false);
  assert.equal(reconciled.reconciliationReason, 'RAZORPAY_ORDER_ID_CONFLICT');
});

test('recordUncertain preserves CREATING and clears the lease', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createRequestStarted: true,
  }));

  const result = await repository.recordUncertain({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    error: { code: 'TIMEOUT', statusCode: null },
    nowIso: new Date(NOW + 1000).toISOString(),
  });

  assert.equal(result.type, 'uncertain');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.status, 'CREATING');
  assert.equal(stored.createRequestStarted, true);
  assert.equal(stored.createUncertainSince, new Date(NOW + 1000).toISOString());
  assert.equal(stored.createLeaseToken, null);
});

test('recordFailed transitions to FAILED only with the current lease', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent());

  const stale = await repository.recordFailed({
    orderId: ORDER_ID,
    leaseToken: 'stale',
    error: { code: 'BAD_REQUEST' },
    nowIso: new Date(NOW).toISOString(),
  });
  assert.equal(stale.type, 'lease_lost');

  const result = await repository.recordFailed({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    error: { code: 'BAD_REQUEST' },
    nowIso: new Date(NOW).toISOString(),
  });
  assert.equal(result.type, 'failed');
  assert.equal(
    firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID).status,
    'FAILED'
  );
});

test('recovery match adopts exactly one order and clears lease', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createRequestStarted: true,
  }));

  const result = await repository.recordRecoveryResult({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    outcome: 'match',
    order: { id: 'order_A', amount: 11500, currency: 'INR' },
    nowMs: NOW,
    nowIso: new Date(NOW).toISOString(),
    maxLookupRounds: 5,
    retryAfterMs: 15000,
  });

  assert.equal(result.type, 'created');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.status, 'CREATED');
  assert.equal(stored.razorpayOrderId, 'order_A');
  assert.equal(stored.createLeaseToken, null);
});

test('recovery empty result retries then reconciles after the bounded rounds', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createRequestStarted: true,
    lookupAttempts: 3,
  }));

  const retry = await repository.recordRecoveryResult({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    outcome: 'empty',
    nowMs: NOW,
    nowIso: new Date(NOW).toISOString(),
    maxLookupRounds: 5,
    retryAfterMs: 15000,
  });
  assert.equal(retry.type, 'retry');
  assert.equal(retry.retryAfterMs, 15000);
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.status, 'CREATING');
  assert.equal(stored.lookupAttempts, 4);
  assert.equal(stored.nextLookupAt, NOW + 15000);

  firestore.updateDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, {
    createLeaseToken: 'lease-2',
    createLeaseExpiresAt: NOW + 15000,
  });
  const final = await repository.recordRecoveryResult({
    orderId: ORDER_ID,
    leaseToken: 'lease-2',
    outcome: 'empty',
    nowMs: NOW,
    nowIso: new Date(NOW).toISOString(),
    maxLookupRounds: 5,
    retryAfterMs: 15000,
  });
  assert.equal(final.type, 'reconciliation');
});

test('incomplete recovery lookup stays CREATING and records retry metadata', async () => {
  const { firestore, repository } = makeRepository();
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent({
    createRequestStarted: true,
  }));

  const result = await repository.recordRecoveryResult({
    orderId: ORDER_ID,
    leaseToken: 'lease-1',
    outcome: 'incomplete',
    error: { code: 'LOOKUP_FAILED' },
    nowMs: NOW,
    nowIso: new Date(NOW).toISOString(),
    maxLookupRounds: 5,
    retryAfterMs: 5000,
  });

  assert.equal(result.type, 'pending');
  const stored = firestore.getDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID);
  assert.equal(stored.status, 'CREATING');
  assert.equal(stored.lastLookupError.code, 'LOOKUP_FAILED');
  assert.equal(stored.nextLookupAt, NOW + 5000);
});

test('getById returns stored intent or null', async () => {
  const { firestore, repository } = makeRepository();
  assert.equal(await repository.getById(ORDER_ID), null);
  firestore.setDocument(PAYMENT_INTENT_COLLECTION, ORDER_ID, makeIntent());
  assert.equal((await repository.getById(ORDER_ID)).orderId, ORDER_ID);
});
