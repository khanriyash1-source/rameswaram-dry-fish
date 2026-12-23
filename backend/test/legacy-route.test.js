'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { once } = require('node:events');
const { createLegacyRouter } = require('../src/routes/legacy');

const BASE_CONFIG = Object.freeze({
  minAndroidVersionCode: 0,
  playStoreUrl: '',
  legacyCheckoutMode: 'active',
  checkoutMaintenance: false,
});

function sign(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function authMiddleware(req, res, next) {
  const header = req.get('authorization') || '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match || !['user-a', 'user-b'].includes(match[1])) {
    return res.status(401).json({ success: false, code: 'UNAUTHENTICATED' });
  }
  req.user = { uid: match[1] };
  return next();
}

function createFakeRazorpay() {
  const calls = { create: [], fetch: [] };
  return {
    calls,
    client: {
      orders: {
        async create(options) {
          calls.create.push(options);
          return {
            id: 'payorder_1',
            amount: options.amount,
            currency: options.currency,
            receipt: options.receipt,
          };
        },
      },
      payments: {
        async fetch(id) {
          calls.fetch.push(id);
          return {
            id: 'pay_test_1',
            order_id: 'payorder_1',
            status: 'captured',
            amount: 1500,
            currency: 'INR',
          };
        },
      },
    },
  };
}

async function withLegacyServer(options, callback) {
  const config = { ...BASE_CONFIG, ...(options.config || {}) };
  const razorpay = options.razorpay || createFakeRazorpay();
  const verifyCalls = [];
  const verifyIdToken = options.verifyIdToken || (async (token) => {
    verifyCalls.push(token);
    if (token === 'valid-token') {
      return {
        uid: 'google-uid',
        name: ' Real User ',
        email: 'real@example.com',
        picture: 'https://example.com/photo.jpg',
      };
    }
    throw new Error('auth/invalid-token');
  });
  const app = express();
  app.use(express.json({
    verify(req, res, buffer) {
      req.rawBody = buffer;
    },
  }));
  app.use(
    '/api/v1',
    createLegacyRouter({
      config,
      authMiddleware,
      clientPolicyMiddleware: options.clientPolicyMiddleware,
      razorpay: razorpay.client,
      keyId: 'rzp_test_key',
      keySecret: 'test-secret',
      webhookSecret: options.webhookSecret === undefined ? 'webhook-secret' : options.webhookSecret,
      verifyIdToken,
    })
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  async function request(pathname, {
    method = 'GET',
    token,
    tokenHeader,
    body,
    rawBody,
    headers = {},
  } = {}) {
    const requestHeaders = { ...headers };
    if (body !== undefined || rawBody !== undefined) {
      requestHeaders['content-type'] = requestHeaders['content-type'] || 'application/json';
    }
    if (tokenHeader) {
      requestHeaders.authorization = tokenHeader;
    } else if (token) {
      requestHeaders.authorization = `Bearer ${token}`;
    }
    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: requestHeaders,
      body: rawBody !== undefined
        ? rawBody
        : body !== undefined
          ? JSON.stringify(body)
          : undefined,
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, body: json, headers: response.headers };
  }

  try {
    await callback({ request, razorpay, verifyCalls });
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('legacy Google auth verifies tokens and never returns a hardcoded user', async () => {
  await withLegacyServer({}, async ({ request, verifyCalls }) => {
    const missing = await request('/auth/google', { method: 'POST', body: {} });
    assert.equal(missing.status, 400);

    const invalid = await request('/auth/google', {
      method: 'POST',
      body: { token: 'bad-token' },
    });
    assert.equal(invalid.status, 401);

    const valid = await request('/auth/google', {
      method: 'POST',
      body: { token: 'valid-token' },
    });
    assert.equal(valid.status, 200);
    assert.deepEqual(valid.body, {
      success: true,
      data: {
        id: 'google-uid',
        name: 'Real User',
        email: 'real@example.com',
        phone: null,
        avatar: 'https://example.com/photo.jpg',
        image: 'https://example.com/photo.jpg',
        role: 'USER',
      },
    });
    assert.deepEqual(verifyCalls, ['bad-token', 'valid-token']);
  });
});

test('legacy orders are authenticated, owner-scoped, verified, and marked paid by a signed webhook', async () => {
  await withLegacyServer({}, async ({ request, razorpay }) => {
    const unauthenticated = await request('/orders', {
      method: 'POST',
      body: { userId: 'user-b', items: [] },
    });
    assert.equal(unauthenticated.status, 401);

    const created = await request('/orders', {
      method: 'POST',
      token: 'user-a',
      body: {
        userId: 'user-b',
        items: [{ productId: 'p1', quantity: 1 }],
        paymentMethod: 'RAZORPAY',
        address: {
          name: ' Buyer ',
          phone: '9876543210',
          street: 'Main Street',
          city: 'Rameswaram',
          state: 'Tamil Nadu',
          pincode: '623526',
        },
        subtotal: 1500,
        total: 1500,
      },
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.data.id, 'order_1');
    assert.equal(created.body.data.userId, 'user-a');
    assert.equal(created.body.data.paymentStatus, 'PENDING');
    assert.equal(created.body.data.shippingAddress.name, 'Buyer');

    const hidden = await request('/orders/order_1', { token: 'user-b' });
    assert.equal(hidden.status, 404);
    const own = await request('/orders/order_1', { token: 'user-a' });
    assert.equal(own.status, 200);
    assert.equal(own.body.data.id, 'order_1');

    const pendingList = await request('/orders', { token: 'user-a' });
    assert.deepEqual(pendingList.body.data, []);

    const foreignPaymentOrder = await request('/razorpay/create-order', {
      method: 'POST',
      token: 'user-b',
      body: { amount: 1500, orderId: 'order_1' },
    });
    assert.equal(foreignPaymentOrder.status, 404);
    assert.equal(razorpay.calls.create.length, 0);

    const underpaidOrder = await request('/razorpay/create-order', {
      method: 'POST',
      token: 'user-a',
      body: { amount: 100, orderId: 'order_1' },
    });
    assert.equal(underpaidOrder.status, 400);
    assert.equal(underpaidOrder.body.code, 'ORDER_AMOUNT_MISMATCH');
    assert.equal(razorpay.calls.create.length, 0);

    const paymentOrder = await request('/razorpay/create-order', {
      method: 'POST',
      token: 'user-a',
      body: { amount: 1500, orderId: 'order_1', receipt: 'receipt_1' },
    });
    assert.equal(paymentOrder.status, 200);
    assert.deepEqual(paymentOrder.body.data, {
      orderId: 'payorder_1',
      amount: 1500,
      currency: 'INR',
      keyId: 'rzp_test_key',
    });
    assert.deepEqual(razorpay.calls.create[0], {
      amount: 1500,
      currency: 'INR',
      receipt: 'receipt_1',
    });

    const incomplete = await request('/razorpay/verify-payment', {
      method: 'POST',
      token: 'user-a',
      body: { razorpay_order_id: 'payorder_1' },
    });
    assert.equal(incomplete.status, 400);

    const otherUserVerify = await request('/razorpay/verify-payment', {
      method: 'POST',
      token: 'user-b',
      body: {
        razorpay_order_id: 'payorder_1',
        razorpay_payment_id: 'pay_test_1',
        razorpay_signature: sign('test-secret', 'payorder_1|pay_test_1'),
      },
    });
    assert.equal(otherUserVerify.status, 404);

    const badSignature = await request('/razorpay/verify-payment', {
      method: 'POST',
      token: 'user-a',
      body: {
        razorpay_order_id: 'payorder_1',
        razorpay_payment_id: 'pay_test_1',
        razorpay_signature: 'invalid',
      },
    });
    assert.equal(badSignature.status, 400);
    assert.equal(razorpay.calls.fetch.length, 0);

    const verified = await request('/razorpay/verify-payment', {
      method: 'POST',
      token: 'user-a',
      body: {
        razorpay_order_id: 'payorder_1',
        razorpay_payment_id: 'pay_test_1',
        razorpay_signature: sign('test-secret', 'payorder_1|pay_test_1'),
      },
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.data, 'pay_test_1');
    assert.deepEqual(razorpay.calls.fetch, ['pay_test_1']);

    const event = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: 'payorder_1',
            amount: 1500,
            status: 'captured',
            currency: 'INR',
          },
        },
      },
    };
    const rawBody = JSON.stringify(event, null, 2);
    const invalidWebhook = await request('/razorpay/webhook', {
      method: 'POST',
      rawBody,
      headers: { 'x-razorpay-signature': 'invalid' },
    });
    assert.equal(invalidWebhook.status, 400);

    const webhook = await request('/razorpay/webhook', {
      method: 'POST',
      rawBody,
      headers: { 'x-razorpay-signature': sign('webhook-secret', rawBody) },
    });
    assert.equal(webhook.status, 200);
    assert.deepEqual(webhook.body, { success: true });

    const paidList = await request('/orders', { token: 'user-a' });
    assert.equal(paidList.status, 200);
    assert.equal(paidList.body.data.length, 1);
    assert.equal(paidList.body.data[0].paymentStatus, 'PAID');
    assert.equal(paidList.body.data[0].paymentId, 'pay_test_1');

    const otherList = await request('/orders', { token: 'user-b' });
    assert.deepEqual(otherList.body.data, []);
  });
});

test('legacy version gating blocks old Android creation but not browser or verification traffic', async () => {
  await withLegacyServer(
    { config: { minAndroidVersionCode: 21 } },
    async ({ request }) => {
      const oldAndroid = await request('/orders', {
        method: 'POST',
        token: 'user-a',
        headers: { 'user-agent': 'okhttp/4.12.0' },
        body: { items: [] },
      });
      assert.equal(oldAndroid.status, 426);
      assert.equal(oldAndroid.body.code, 'ANDROID_UPDATE_REQUIRED');
      assert.equal(oldAndroid.body.minVersionCode, 21);

      const newAndroid = await request('/orders', {
        method: 'POST',
        token: 'user-a',
        headers: {
          'x-app-platform': 'android',
          'x-app-version-code': '21',
        },
        body: { items: [] },
      });
      assert.equal(newAndroid.status, 200);

      const browser = await request('/orders', {
        method: 'POST',
        token: 'user-a',
        headers: { 'user-agent': 'Mozilla/5.0' },
        body: { items: [] },
      });
      assert.equal(browser.status, 200);

      const verification = await request('/razorpay/verify-payment', {
        method: 'POST',
        token: 'user-a',
        headers: { 'user-agent': 'okhttp/4.12.0' },
        body: {},
      });
      assert.equal(verification.status, 400);
    }
  );
});

test('legacy maintenance blocks only creation while read and verification remain available', async () => {
  await withLegacyServer(
    { config: { checkoutMaintenance: true } },
    async ({ request }) => {
      const orders = await request('/orders', {
        method: 'POST',
        token: 'user-a',
        body: { items: [] },
      });
      assert.equal(orders.status, 503);
      assert.equal(orders.body.code, 'LEGACY_CHECKOUT_MAINTENANCE');
      assert.equal(orders.body.retryable, false);

      const payment = await request('/razorpay/create-order', {
        method: 'POST',
        token: 'user-a',
        body: { amount: 1500 },
      });
      assert.equal(payment.status, 503);
      assert.equal(payment.body.code, 'LEGACY_CHECKOUT_MAINTENANCE');

      const list = await request('/orders', { token: 'user-a' });
      assert.equal(list.status, 200);

      const verification = await request('/razorpay/verify-payment', {
        method: 'POST',
        token: 'user-a',
        body: {},
      });
      assert.equal(verification.status, 400);
    }
  );
});

test('legacy retired mode returns 410 for orders but keeps signed webhook processing available', async () => {
  await withLegacyServer(
    {
      config: {
        legacyCheckoutMode: 'retired',
        playStoreUrl: 'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish',
      },
    },
    async ({ request }) => {
      const list = await request('/orders', { token: 'user-a' });
      assert.equal(list.status, 410);
      assert.equal(list.body.code, 'LEGACY_CHECKOUT_RETIRED');
      assert.equal(
        list.body.playStoreUrl,
        'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish'
      );

      const create = await request('/orders', {
        method: 'POST',
        body: { items: [] },
      });
      assert.equal(create.status, 410);

      const rawBody = JSON.stringify({ event: 'payment.captured', payload: {} });
      const webhook = await request('/razorpay/webhook', {
        method: 'POST',
        rawBody,
        headers: { 'x-razorpay-signature': sign('webhook-secret', rawBody) },
      });
      assert.equal(webhook.status, 200);
    }
  );
});

test('legacy order creation rejects COD requests without storing an order', async () => {
  await withLegacyServer({}, async ({ request }) => {
    for (const paymentMethod of ['COD', 'cod']) {
      const rejected = await request('/orders', {
        method: 'POST',
        token: 'user-a',
        body: {
          items: [{ productId: 'p1', quantity: 1 }],
          paymentMethod,
          subtotal: 1500,
          total: 1500,
        },
      });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.success, false);
      assert.equal(rejected.body.message, 'Invalid payment method');
    }

    const own = await request('/orders', { token: 'user-a' });
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.data, []);
  });
});

test('legacy webhook fails closed when its signing secret is not configured', async () => {
  await withLegacyServer(
    { webhookSecret: '' },
    async ({ request }) => {
      const webhook = await request('/razorpay/webhook', {
        method: 'POST',
        body: { event: 'payment.captured' },
      });
      assert.equal(webhook.status, 503);
      assert.equal(webhook.body.code, 'WEBHOOK_NOT_CONFIGURED');
    }
  );
});
