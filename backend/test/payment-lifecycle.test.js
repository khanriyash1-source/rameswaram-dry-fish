'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createFakeFirestore } = require('./payment-intent-fakes');
const { computePaymentSignature } = require('../src/checkout/payment-signature');
const { createOrderFinalizationService } = require('../src/checkout/order-finalization-service');
const { createPaymentVerificationService } = require('../src/checkout/payment-verification-service');
const { createWebhookService } = require('../src/checkout/webhook-service');
const { createCodOrderService } = require('../src/checkout/cod-order-service');
const { createAdminOrderService } = require('../src/checkout/admin-order-service');
const { createOrderStatusService } = require('../src/checkout/order-status-service');

const UID = 'verified-user-1';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const RZ_ORDER_ID = 'order_test123456';
const RZ_PAYMENT_ID = 'pay_test123456';
const KEY_SECRET = 'test_key_secret';
const WEBHOOK_SECRET = 'test_webhook_secret';
const TOTAL = 20000;

function snapshot() {
  return {
    items: [
      {
        productId: 'prod-1',
        skuId: 'sku-1',
        productName: 'Dry Fish',
        productImage: 'https://example.test/fish.jpg',
        weight: '500g',
        unitPrice: 10000,
        quantity: 2,
      },
    ],
    shippingAddress: {
      name: 'Test Buyer',
      phone: '9876543210',
      street: '1 Beach Road',
      city: 'Rameswaram',
      state: 'Tamil Nadu',
      pincode: '623526',
    },
    notes: 'careful packing',
    subtotal: 20000,
    deliveryCharge: 0,
    discount: 0,
    total: TOTAL,
    currency: 'INR',
  };
}

function intent(overrides = {}) {
  return {
    uid: UID,
    orderId: ORDER_ID,
    draftHash: 'a'.repeat(64),
    receipt: `rdf_${ORDER_ID}`,
    paymentMethod: 'RAZORPAY',
    snapshot: snapshot(),
    orderNumber: `RDF-${ORDER_ID}`,
    status: 'CREATED',
    razorpayOrderId: RZ_ORDER_ID,
    createdAt: '2026-12-20T00:00:00.000Z',
    createdAtEpochSeconds: 1797724800,
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeGateway({
  paymentStatus = 'captured',
  paymentAmount = TOTAL,
  orderStatus = 'paid',
  amountPaid = TOTAL,
  captureBehavior,
  fetchPaymentFailures = 0,
} = {}) {
  const state = {
    paymentStatus,
    captureCalls: 0,
    fetchPaymentCalls: 0,
    fetchOrderCalls: 0,
    fetchOrderPaymentsCalls: 0,
  };
  const payment = {
    id: RZ_PAYMENT_ID,
    order_id: RZ_ORDER_ID,
    amount: paymentAmount,
    currency: 'INR',
    status: state.paymentStatus,
    notes: { orderId: ORDER_ID, uid: UID },
  };
  const order = {
    id: RZ_ORDER_ID,
    amount: TOTAL,
    currency: 'INR',
    receipt: `rdf_${ORDER_ID}`,
    notes: { orderId: ORDER_ID, uid: UID },
    status: orderStatus,
    amount_paid: amountPaid,
  };
  let failures = fetchPaymentFailures;
  const gateway = {
    state,
    setPaymentStatus(status) {
      state.paymentStatus = status;
      payment.status = status;
    },
    setAmount(amount) {
      payment.amount = amount;
    },
    async fetchPayment() {
      state.fetchPaymentCalls += 1;
      if (failures > 0) {
        failures -= 1;
        return { ok: false, code: 'NETWORK_ERROR', statusCode: null };
      }
      return { ok: true, payment: { ...payment } };
    },
    async capturePayment(args) {
      state.captureCalls += 1;
      if (captureBehavior === 'fail-still-authorized') {
        return { ok: false, code: 'CAPTURE_FAILED', statusCode: 500 };
      }
      assert.equal(args.paymentId, RZ_PAYMENT_ID);
      assert.equal(args.amount, TOTAL);
      assert.equal(args.currency, 'INR');
      state.paymentStatus = 'captured';
      payment.status = 'captured';
      return { ok: true, payment: { ...payment, status: 'captured' } };
    },
    async fetchOrder() {
      state.fetchOrderCalls += 1;
      return { ok: true, order: { ...order } };
    },
    async fetchOrderPayments() {
      state.fetchOrderPaymentsCalls += 1;
      return {
        ok: true,
        payments: state.paymentStatus === 'captured' ? [{ ...payment, status: 'captured' }] : [],
      };
    },
  };
  return gateway;
}

function setup(overrides = {}) {
  const firestore = createFakeFirestore();
  const nowRef = { value: 1797724800000 };
  const gateway = makeGateway(overrides.gateway);
  const finalization = createOrderFinalizationService({
    firestore,
    now: () => nowRef.value,
  });
  const verification = createPaymentVerificationService({
    firestore,
    razorpayGateway: gateway,
    finalizationService: finalization,
    keySecret: KEY_SECRET,
    now: () => nowRef.value,
  });
  const webhook = createWebhookService({
    firestore,
    razorpayGateway: gateway,
    finalizationService: finalization,
    verificationService: verification,
    webhookSecret: WEBHOOK_SECRET,
    now: () => nowRef.value,
  });
  const status = createOrderStatusService({
    firestore,
    verificationService: verification,
    finalizationService: finalization,
    unpaidGraceSeconds: 180,
    now: () => nowRef.value,
  });
  if (overrides.intent) firestore.setDocument('payment_intents', ORDER_ID, overrides.intent);
  return { firestore, gateway, finalization, verification, webhook, status, nowRef };
}

function verifyBody(signature = null) {
  return {
    orderId: ORDER_ID,
    razorpay_order_id: RZ_ORDER_ID,
    razorpay_payment_id: RZ_PAYMENT_ID,
    razorpay_signature:
      signature ||
      computePaymentSignature({
        razorpayOrderId: RZ_ORDER_ID,
        razorpayPaymentId: RZ_PAYMENT_ID,
        keySecret: KEY_SECRET,
      }),
  };
}

function webhookSign(raw, secret = WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

function webhookBody(event, entity = {}) {
  return {
    event,
    payload: {
      payment: {
        entity: {
          id: RZ_PAYMENT_ID,
          order_id: RZ_ORDER_ID,
          amount: TOTAL,
          currency: 'INR',
          status: 'captured',
          notes: { orderId: ORDER_ID, uid: UID },
          ...entity,
        },
      },
    },
  };
}

test('verify-payment finalizes an authoritative captured payment exactly once and repairs mirrors on retry', async () => {
  const { firestore, gateway, verification } = setup({ intent: intent() });
  const result = await verification.verifyPayment({ uid: UID, body: verifyBody() });
  assert.equal(result.type, 'payment_verified');
  assert.equal(result.data.state, 'FINALIZED');
  assert.equal(result.data.paymentStatus, 'PAID');
  assert.equal(result.data.orderStatus, 'CONFIRMED');
  assert.equal(gateway.state.fetchPaymentCalls, 1);
  assert.equal(gateway.state.fetchOrderCalls, 1);

  const stored = firestore.getDocument('payment_intents', ORDER_ID);
  assert.equal(stored.status, 'FINALIZED');
  assert.equal(stored.finalizedPaymentId, RZ_PAYMENT_ID);
  const customer = firestore.getDocument(`users/${UID}/orders`, ORDER_ID);
  const admin = firestore.getDocument('all_orders', ORDER_ID);
  assert.equal(customer.paymentStatus, 'PAID');
  assert.deepEqual(admin, customer);
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);

  firestore.setDocument(`users/${UID}/orders`, ORDER_ID, undefined);
  const retry = await verification.verifyPayment({ uid: UID, body: verifyBody() });
  assert.equal(retry.data.alreadyFinalized, true);
  assert.equal(gateway.state.fetchPaymentCalls, 1);
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);
  assert.equal(firestore.getDocument(`users/${UID}/orders`, ORDER_ID).paymentStatus, 'PAID');
});

test('verify-payment rejects bad signatures and wrong ownership before Razorpay lookup', async () => {
  const { firestore, gateway, verification } = setup({ intent: intent() });
  await assert.rejects(
    () => verification.verifyPayment({ uid: UID, body: verifyBody('0'.repeat(64)) }),
    (error) => error.code === 'INVALID_PAYMENT_SIGNATURE' && error.status === 400
  );
  assert.equal(gateway.state.fetchPaymentCalls, 0);
  firestore.setDocument('payment_intents', ORDER_ID, intent({ uid: 'someone-else' }));
  await assert.rejects(
    () => verification.verifyPayment({ uid: UID, body: verifyBody() }),
    (error) => error.code === 'ORDER_NOT_FOUND' && error.status === 404
  );
  assert.equal(gateway.state.fetchPaymentCalls, 0);
});

test('verify-payment captures an authorized payment with the exact server amount and re-fetches it', async () => {
  const { firestore, gateway, verification } = setup({
    intent: intent(),
    gateway: { paymentStatus: 'authorized', orderStatus: 'attempted', amountPaid: 0 },
  });
  const result = await verification.verifyPayment({ uid: UID, body: verifyBody() });
  assert.equal(result.data.state, 'FINALIZED');
  assert.equal(gateway.state.captureCalls, 1);
  assert.equal(gateway.state.fetchPaymentCalls, 2);
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'FINALIZED');
});

test('verify-payment leaves an uncaptured authorization pending without failing the order permanently', async () => {
  const { firestore, gateway, verification } = setup({
    intent: intent(),
    gateway: {
      paymentStatus: 'authorized',
      orderStatus: 'attempted',
      amountPaid: 0,
      captureBehavior: 'fail-still-authorized',
    },
  });
  await assert.rejects(
    () => verification.verifyPayment({ uid: UID, body: verifyBody() }),
    (error) => error.code === 'PAYMENT_NOT_CAPTURED' && error.status === 409
  );
  assert.equal(gateway.state.captureCalls, 1);
  assert.equal(gateway.state.fetchPaymentCalls, 2);
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'CREATED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID), undefined);
  assert.equal(firestore.getDocument('users', UID), undefined);
});

test('verify-payment quarantines amount mismatches and never creates order documents', async () => {
  const { firestore, verification } = setup({
    intent: intent(),
    gateway: { paymentAmount: TOTAL - 100 },
  });
  await assert.rejects(
    () => verification.verifyPayment({ uid: UID, body: verifyBody() }),
    (error) => error.code === 'PAYMENT_RECONCILIATION' && error.status === 409
  );
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'RECONCILIATION');
  assert.equal(firestore.getDocument('order_anomalies', ORDER_ID).code, 'PAYMENT_AMOUNT_MISMATCH');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID), undefined);
  assert.equal(firestore.getDocument(`users/${UID}/orders`, ORDER_ID), undefined);
});

test('webhook verifies raw-body signature, finalizes once, and deduplicates event IDs', async () => {
  const { firestore, gateway, webhook } = setup({ intent: intent() });
  const eventId = 'evt_captured_1';
  const body = webhookBody('payment.captured');
  const raw = JSON.stringify(body);
  const signature = webhookSign(raw);
  const first = await webhook.processWebhook({ rawBody: raw, signature, eventId, body });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.data.status, 'PROCESSED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'FINALIZED');
  assert.equal(firestore.getDocument('webhook_events', eventId).status, 'PROCESSED');
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);

  const second = await webhook.processWebhook({ rawBody: raw, signature, eventId, body });
  assert.equal(second.body.data.status, 'DUPLICATE');
  assert.equal(gateway.state.fetchPaymentCalls, 1);
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);
});

test('webhook rejects invalid signature and does not finalize authorized or failed attempts', async () => {
  const { firestore, gateway, webhook } = setup({ intent: intent() });
  const unauthorizedBody = webhookBody('payment.authorized', { status: 'authorized' });
  const rawUnauthorized = JSON.stringify(unauthorizedBody);
  await assert.rejects(
    () =>
      webhook.processWebhook({
        rawBody: rawUnauthorized,
        signature: '0'.repeat(64),
        eventId: 'evt_bad_sig',
        body: unauthorizedBody,
      }),
    (error) => error.code === 'INVALID_WEBHOOK_SIGNATURE' && error.status === 400
  );

  const authorized = await webhook.processWebhook({
    rawBody: rawUnauthorized,
    signature: webhookSign(rawUnauthorized),
    eventId: 'evt_authorized',
    body: unauthorizedBody,
  });
  assert.equal(authorized.body.data.status, 'AUTHORIZED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'CREATED');
  assert.equal(gateway.state.fetchPaymentCalls, 0);

  const failedBody = webhookBody('payment.failed', { status: 'failed' });
  const rawFailed = JSON.stringify(failedBody);
  const failed = await webhook.processWebhook({
    rawBody: rawFailed,
    signature: webhookSign(rawFailed),
    eventId: 'evt_failed',
    body: failedBody,
  });
  assert.equal(failed.body.data.status, 'FAILED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'CREATED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID), undefined);
});

test('webhook resolves the intent through the Razorpay order index', async () => {
  const { firestore, webhook } = setup({ intent: intent() });
  firestore.setDocument('razorpay_order_index', RZ_ORDER_ID, {
    orderId: ORDER_ID,
    razorpayOrderId: RZ_ORDER_ID,
  });
  const body = webhookBody('payment.captured');
  const raw = JSON.stringify(body);
  const result = await webhook.processWebhook({
    rawBody: raw,
    signature: webhookSign(raw),
    eventId: 'evt_index',
    body,
  });
  assert.equal(result.body.data.status, 'PROCESSED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'FINALIZED');
});

test('COD order creation and admin collection update counters exactly once', async () => {
  const firestore = createFakeFirestore();
  const now = { value: 1797724800000 };
  const codDraft = {
    paymentMethod: 'COD',
    currency: 'INR',
    items: [{ productId: 'prod-1', skuId: 'sku-1', quantity: 2 }],
    shippingAddress: snapshot().shippingAddress,
    notes: '',
  };
  const pricingService = {
    async priceDraft() {
      return {
        draft: codDraft,
        pricing: {
          items: snapshot().items,
          subtotal: 20000,
          deliveryCharge: 0,
          discount: 0,
          total: TOTAL,
          currency: 'INR',
        },
      };
    },
  };
  const cod = createCodOrderService({ firestore, pricingService, now: () => now.value });
  const admin = createAdminOrderService({ firestore, now: () => now.value });
  const body = { orderId: ORDER_ID, draft: codDraft };
  const created = await cod.createCodOrder({ uid: UID, body });
  assert.equal(created.data.state, 'COD_PENDING');
  assert.equal(created.data.paymentStatus, 'PENDING');
  assert.equal(created.data.orderStatus, 'PENDING');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'COD_PENDING');
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
  assert.equal(firestore.getDocument('users', UID).totalSpent || 0, 0);
  assert.equal(firestore.getDocument(`users/${UID}/counter_events`, `spend__${ORDER_ID}`), undefined);

  const retried = await cod.createCodOrder({ uid: UID, body });
  assert.equal(retried.data.state, 'COD_PENDING');
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);

  const shipped = await admin.updateOrderStatus({
    adminUid: 'admin-1',
    orderId: ORDER_ID,
    status: 'SHIPPED',
  });
  assert.equal(shipped.data.status, 'SHIPPED');
  assert.equal(firestore.getDocument(`users/${UID}/orders`, ORDER_ID).status, 'SHIPPED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID).status, 'SHIPPED');

  const collected = await cod.collectCodPayment({ adminUid: 'admin-1', orderId: ORDER_ID });
  assert.equal(collected.data.state, 'COD_COLLECTED');
  assert.equal(collected.data.paymentStatus, 'PAID');
  assert.equal(collected.data.orderStatus, 'SHIPPED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'COD_COLLECTED');
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);

  const again = await cod.collectCodPayment({ adminUid: 'admin-1', orderId: ORDER_ID });
  assert.equal(again.data.state, 'COD_COLLECTED');
  assert.equal(firestore.getDocument('users', UID).totalSpent, TOTAL);
  assert.equal(firestore.getDocument('users', UID).orderCount, 1);
});

test('status endpoint marks unpaid after two observations separated by grace and late capture can still finalize', async () => {
  const { firestore, gateway, verification, status, nowRef } = setup({
    intent: intent(),
    gateway: { paymentStatus: 'failed', orderStatus: 'created', amountPaid: 0 },
  });
  const first = await status.getStatus({ uid: UID, orderId: ORDER_ID });
  assert.equal(first.data.state, 'PENDING');
  assert.equal(
    firestore.getDocument('payment_intents', ORDER_ID).unpaidObservedAt,
    new Date(nowRef.value).toISOString()
  );

  nowRef.value += 179000;
  const early = await status.getStatus({ uid: UID, orderId: ORDER_ID });
  assert.equal(early.data.state, 'PENDING');

  nowRef.value += 2000;
  const expired = await status.getStatus({ uid: UID, orderId: ORDER_ID });
  assert.equal(expired.data.state, 'FAILED');
  assert.equal(expired.data.reason, 'UNPAID_GRACE_EXPIRED');
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'FAILED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID), undefined);

  gateway.setPaymentStatus('captured');
  const late = await verification.verifyPayment({ uid: UID, body: verifyBody() });
  assert.equal(late.data.state, 'FINALIZED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID).paymentStatus, 'PAID');
});

test('status endpoint reports captured payments for verification without finalizing on GET', async () => {
  const { firestore, status } = setup({
    intent: intent(),
    gateway: { paymentStatus: 'captured', orderStatus: 'created', amountPaid: 0 },
  });
  const result = await status.getStatus({ uid: UID, orderId: ORDER_ID });
  assert.equal(result.data.state, 'PAYMENT_CAPTURED');
  assert.equal(result.data.capturedPaymentId, RZ_PAYMENT_ID);
  assert.equal(firestore.getDocument('payment_intents', ORDER_ID).status, 'CREATED');
  assert.equal(firestore.getDocument('all_orders', ORDER_ID), undefined);
});
