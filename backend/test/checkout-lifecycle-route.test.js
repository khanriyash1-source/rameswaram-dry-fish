'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const {
  createCheckoutRouter,
  createVerifyPaymentHandler,
  createWebhookHandler,
} = require('../src/routes/checkout');
const { createMockRes } = require('./helpers');

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const UID = 'verified-uid';

async function withServer(router, callback, { raw = false } = {}) {
  const app = express();
  app.use(
    express.json(
      raw
        ? {
            verify: (req, res, buf) => {
              req.rawBody = buf;
            },
          }
        : undefined
    )
  );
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

const passAuth = (req, res, next) => {
  req.user = { uid: UID, email: 'buyer@example.com', email_verified: true };
  next();
};

const allowAdmin = (req, res, next) => next();

test('verify-payment route requires auth and maps a verified payment response', async () => {
  const calls = [];
  const service = {
    async verifyPayment(args) {
      calls.push(args);
      return {
        type: 'payment_verified',
        data: { state: 'FINALIZED', orderId: ORDER_ID, paymentStatus: 'PAID' },
      };
    },
  };
  const router = createCheckoutRouter({
    authMiddleware: passAuth,
    getService: () => service,
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/checkout/verify-payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: ORDER_ID }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.message, undefined);
    assert.equal(body.data.state, 'FINALIZED');
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].uid, UID);
});

test('status route requires auth and passes the path order ID', async () => {
  const calls = [];
  const service = {
    async getStatus(args) {
      calls.push(args);
      return { type: 'order_status', data: { state: 'PENDING', orderId: ORDER_ID } };
    },
  };
  const unauthRouter = createCheckoutRouter({
    authMiddleware: (req, res) =>
      res.status(401).json({ success: false, code: 'UNAUTHENTICATED' }),
    getService: () => service,
  });
  await withServer(unauthRouter, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/v1/checkout/${ORDER_ID}/status`);
    assert.equal(denied.status, 401);
  });

  const router = createCheckoutRouter({
    authMiddleware: passAuth,
    getService: () => service,
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/checkout/${ORDER_ID}/status`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.state, 'PENDING');
  });
  assert.deepEqual(calls[0], { uid: UID, orderId: ORDER_ID });
});

test('webhook route verifies with exact raw body and returns service acknowledgement', async () => {
  const calls = [];
  const service = {
    async processWebhook(args) {
      calls.push(args);
      return { statusCode: 200, body: { success: true, data: { status: 'PROCESSED' } } };
    },
  };
  const router = createCheckoutRouter({ getService: () => service });
  const payload = JSON.stringify({ event: 'payment.captured', payload: {} });
  await withServer(
    router,
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/checkout/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': 'abc123',
          'x-razorpay-event-id': 'evt_route_1',
        },
        body: payload,
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).data.status, 'PROCESSED');
    },
    { raw: true }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signature, 'abc123');
  assert.equal(calls[0].eventId, 'evt_route_1');
  assert.equal(Buffer.isBuffer(calls[0].rawBody), true);
  assert.equal(calls[0].rawBody.toString('utf8'), payload);
});

test('admin status and COD collect routes require admin middleware', async () => {
  const calls = [];
  const service = {
    async updateOrderStatus(args) {
      calls.push({ type: 'status', args });
      return {
        type: 'order_status',
        data: { orderId: ORDER_ID, status: args.status },
      };
    },
    async collectCodPayment(args) {
      calls.push({ type: 'collect', args });
      return { type: 'cod_collected', data: { state: 'COD_COLLECTED' } };
    },
  };
  const router = createCheckoutRouter({
    authMiddleware: passAuth,
    adminAuthMiddleware: allowAdmin,
    getService: () => service,
  });
  await withServer(router, async (baseUrl) => {
    const status = await fetch(
      `${baseUrl}/api/v1/checkout/admin/orders/${ORDER_ID}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'SHIPPED' }),
      }
    );
    assert.equal(status.status, 200);
    assert.equal((await status.json()).data.status, 'SHIPPED');

    const collect = await fetch(
      `${baseUrl}/api/v1/checkout/admin/orders/${ORDER_ID}/cod/collect`,
      { method: 'POST' }
    );
    assert.equal(collect.status, 200);
    assert.equal((await collect.json()).data.state, 'COD_COLLECTED');
  });
  assert.equal(calls[0].args.adminUid, UID);
  assert.equal(calls[1].args.adminUid, UID);

  const deniedRouter = createCheckoutRouter({
    authMiddleware: passAuth,
    adminAuthMiddleware: (req, res) =>
      res.status(403).json({ success: false, code: 'ADMIN_FORBIDDEN' }),
    getService: () => service,
  });
  await withServer(deniedRouter, async (baseUrl) => {
    const denied = await fetch(
      `${baseUrl}/api/v1/checkout/admin/orders/${ORDER_ID}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'SHIPPED' }),
      }
    );
    assert.equal(denied.status, 403);
  });
});

test('webhook handler validation errors return mapped status without success', async () => {
  const handler = createWebhookHandler({
    getService: () => ({
      async processWebhook() {
        const error = new Error('bad');
        error.code = 'X';
        throw error;
      },
    }),
  });
  const res = createMockRes();
  await handler(
    {
      rawBody: Buffer.from('{}'),
      body: {},
      get: () => 'value',
    },
    res
  );
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.equal(JSON.stringify(res.body).includes('bad'), false);
});
