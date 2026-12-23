'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { FirebaseAdminUnavailableError } = require('../src/firebase-admin');
const { createFirebaseAuthMiddleware } = require('../src/middleware/firebase-auth');
const { createRateLimiter } = require('../src/middleware/rate-limit');
const { CheckoutError } = require('../src/checkout/errors');
const {
  createCheckoutRouter,
  createCreatePaymentHandler,
} = require('../src/routes/checkout');
const { createMockRes } = require('./helpers');

const ORDER_ID = '11111111-1111-4111-8111-111111111111';

function makeService(result) {
  const calls = [];
  return {
    calls,
    async createPayment(args) {
      calls.push(args);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

async function runHandler(handler, { uid = 'verified-uid', body = {} } = {}) {
  const req = { user: uid === null ? undefined : { uid }, body };
  const res = createMockRes();
  await handler(req, res);
  return res;
}

async function withServer(router, callback) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/checkout', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await callback(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

function post(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/api/v1/checkout/create-payment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('router requires a verified Firebase token before payment initialization', async () => {
  const service = makeService({ type: 'payment_init', data: { orderId: ORDER_ID } });
  const authMiddleware = createFirebaseAuthMiddleware({
    getFirebaseAdminServices: () => ({
      auth: {
        async verifyIdToken(token) {
          if (token !== 'good-token') throw new Error('invalid');
          return { uid: 'verified-uid' };
        },
      },
      firestore: {},
    }),
  });
  const router = createCheckoutRouter({ authMiddleware, getService: () => service });

  await withServer(router, async (baseUrl) => {
    const missing = await post(baseUrl, { orderId: ORDER_ID, draft: {} });
    assert.equal(missing.status, 401);
    assert.equal((await missing.json()).code, 'UNAUTHENTICATED');

    const invalid = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { authorization: 'Bearer bad-token' }
    );
    assert.equal(invalid.status, 401);
    assert.equal(service.calls.length, 0);

    const valid = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { authorization: 'Bearer good-token' }
    );
    assert.equal(valid.status, 200);
    assert.deepEqual(await valid.json(), { success: true, data: { orderId: ORDER_ID } });
    assert.equal(service.calls.length, 1);
    assert.equal(service.calls[0].uid, 'verified-uid');
    assert.equal(service.calls[0].body.orderId, ORDER_ID);
  });
});

test('router rate-limits checkout creation per authenticated user', async () => {
  const service = makeService({ type: 'payment_init', data: { orderId: ORDER_ID } });
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 2,
    code: 'CHECKOUT_RATE_LIMITED',
    now: () => 1_000,
  });
  const router = createCheckoutRouter({
    authMiddleware: (req, res, next) => {
      req.user = { uid: 'verified-uid' };
      next();
    },
    creationRateLimiter: limiter,
    getService: () => service,
  });

  await withServer(router, async (baseUrl) => {
    const first = await post(baseUrl, { orderId: ORDER_ID, draft: {} });
    const second = await post(baseUrl, { orderId: ORDER_ID, draft: {} });
    const third = await post(baseUrl, { orderId: ORDER_ID, draft: {} });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
    assert.equal(third.headers.get('retry-after'), '60');
    assert.deepEqual(await third.json(), {
      success: false,
      code: 'CHECKOUT_RATE_LIMITED',
      message: 'Too many requests. Please try again shortly.',
      retryAfterSeconds: 60,
    });

    const removedCod = await fetch(`${baseUrl}/api/v1/checkout/create-cod-order`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: ORDER_ID, draft: {} }),
    });
    assert.equal(removedCod.status, 404);
    assert.equal(service.calls.length, 2);
  });
});

test('checkout creation rate limit is independent for each authenticated user', async () => {
  const service = makeService({ type: 'payment_init', data: { orderId: ORDER_ID } });
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    code: 'CHECKOUT_RATE_LIMITED',
    now: () => 1_000,
  });
  const router = createCheckoutRouter({
    authMiddleware: (req, res, next) => {
      req.user = { uid: req.get('x-test-uid') };
      next();
    },
    creationRateLimiter: limiter,
    getService: () => service,
  });

  await withServer(router, async (baseUrl) => {
    const userAFirst = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { 'x-test-uid': 'user-a' }
    );
    const userASecond = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { 'x-test-uid': 'user-a' }
    );
    const userBFirst = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { 'x-test-uid': 'user-b' }
    );

    assert.equal(userAFirst.status, 200);
    assert.equal(userASecond.status, 429);
    assert.equal(userBFirst.status, 200);
    assert.deepEqual(service.calls.map((call) => call.uid), ['user-a', 'user-b']);
  });
});

test('router returns 503 when Firebase Admin is not configured', async () => {
  const service = makeService({ type: 'payment_init', data: {} });
  const authMiddleware = createFirebaseAuthMiddleware({
    getFirebaseAdminServices: () => {
      throw new FirebaseAdminUnavailableError('missing_credentials');
    },
  });
  const router = createCheckoutRouter({ authMiddleware, getService: () => service });

  await withServer(router, async (baseUrl) => {
    const response = await post(
      baseUrl,
      { orderId: ORDER_ID, draft: {} },
      { authorization: 'Bearer any-token' }
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'FIREBASE_ADMIN_NOT_CONFIGURED');
    assert.equal(service.calls.length, 0);
  });
});

test('handler maps payment initialization result types to HTTP responses', async () => {
  const cases = [
    [
      { type: 'payment_init', data: { orderId: ORDER_ID, razorpayOrderId: 'order_A' } },
      200,
      (body) => {
        assert.deepEqual(body, {
          success: true,
          data: { orderId: ORDER_ID, razorpayOrderId: 'order_A' },
        });
      },
    ],
    [
      { type: 'finalized', orderId: ORDER_ID },
      200,
      (body) => {
        assert.deepEqual(body, {
          success: true,
          data: { state: 'FINALIZED', orderId: ORDER_ID },
        });
      },
    ],
    [
      { type: 'creating', retryAfterMs: 30000 },
      202,
      (body) => {
        assert.equal(body.code, 'INTENT_CREATING');
        assert.equal(body.retryAfterMs, 30000);
      },
    ],
    [
      { type: 'pending', retryAfterMs: 5000 },
      503,
      (body) => {
        assert.equal(body.code, 'PAYMENT_INIT_PENDING');
        assert.equal(body.retryAfterMs, 5000);
      },
    ],
  ];

  for (const [result, status, check] of cases) {
    const service = makeService(result);
    const handler = createCreatePaymentHandler({ getService: () => service });
    const res = await runHandler(handler);
    assert.equal(res.statusCode, status);
    check(res.body);
  }
});

test('handler returns 401 when auth middleware did not attach a UID', async () => {
  let called = false;
  const handler = createCreatePaymentHandler({
    getService: () => ({
      async createPayment() {
        called = true;
      },
    }),
  });

  const res = await runHandler(handler, { uid: null });

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
  assert.equal(called, false);
});

test('handler maps CheckoutError and unknown failures without leaking details', async () => {
  const conflict = new CheckoutError('ORDER_ID_CONFLICT', 'Order ID already used', {
    status: 409,
    field: 'orderId',
  });
  const conflictHandler = createCreatePaymentHandler({ getService: () => makeService(conflict) });
  const conflictRes = await runHandler(conflictHandler);
  assert.equal(conflictRes.statusCode, 409);
  assert.equal(conflictRes.body.code, 'ORDER_ID_CONFLICT');
  assert.equal(conflictRes.body.field, 'orderId');

  const unknownHandler = createCreatePaymentHandler({
    getService: () => makeService(new Error('secret database detail')),
  });
  const unknownRes = await runHandler(unknownHandler);
  assert.equal(unknownRes.statusCode, 500);
  assert.deepEqual(unknownRes.body, {
    success: false,
    code: 'INTERNAL_ERROR',
    message: 'Payment initialization failed',
  });
  assert.equal(JSON.stringify(unknownRes.body).includes('secret'), false);
});

test('handler returns 500 for an unrecognized service result type', async () => {
  const handler = createCreatePaymentHandler({
    getService: () => makeService({ type: 'unexpected' }),
  });

  const res = await runHandler(handler);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.code, 'INTERNAL_ERROR');
});
