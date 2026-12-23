'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { createAndroidVersionMiddleware } = require('../src/middleware/request-policy');
const { createCheckoutRouter } = require('../src/routes/checkout');

const STORE_URL = 'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish';

function authMiddleware(req, res, next) {
  if (req.get('authorization') !== 'Bearer token') {
    return res.status(401).json({ success: false, code: 'UNAUTHENTICATED' });
  }
  req.user = { uid: 'user-a' };
  return next();
}

function makeService(calls) {
  return {
    async createPayment(args) {
      calls.push(['createPayment', args]);
      return { type: 'payment_init', data: { orderId: args.body.orderId } };
    },
    async verifyPayment(args) {
      calls.push(['verifyPayment', args]);
      return {
        type: 'payment_verified',
        data: { orderId: args.body.orderId, state: 'FINALIZED' },
      };
    },
    async getStatus(args) {
      calls.push(['getStatus', args]);
      return {
        type: 'order_status',
        data: { orderId: args.orderId, state: 'PENDING' },
      };
    },
    async processWebhook(args) {
      calls.push(['processWebhook', args]);
      return { statusCode: 200, body: { success: true } };
    },
  };
}

async function withCheckoutServer({ checkoutMaintenance }, callback) {
  const calls = [];
  const app = express();
  app.use(express.json({
    verify(req, res, buffer) {
      req.rawBody = buffer;
    },
  }));
  app.use(
    '/api/v1/checkout',
    createCheckoutRouter({
      authMiddleware,
      clientPolicyMiddleware: createAndroidVersionMiddleware({
        minVersionCode: 21,
        playStoreUrl: STORE_URL,
      }),
      checkoutMaintenance,
      getService: () => makeService(calls),
    })
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/checkout`;

  async function request(pathname, { method = 'POST', headers = {}, body } = {}) {
    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        authorization: 'Bearer token',
        'content-type': 'application/json',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, body: json };
  }

  try {
    await callback({ request, calls });
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('checkout creation applies Android update gating before calling the service', async () => {
  await withCheckoutServer({ checkoutMaintenance: false }, async ({ request, calls }) => {
    const oldAndroid = await request('/create-payment', {
      headers: {
        'x-app-platform': 'android',
        'x-app-version-code': '20',
      },
      body: { orderId: 'order-1' },
    });
    assert.equal(oldAndroid.status, 426);
    assert.equal(oldAndroid.body.code, 'ANDROID_UPDATE_REQUIRED');
    assert.equal(oldAndroid.body.playStoreUrl, STORE_URL);
    assert.equal(calls.length, 0);

    const currentAndroid = await request('/create-payment', {
      headers: {
        'x-app-platform': 'android',
        'x-app-version-code': '21',
      },
      body: { orderId: 'order-1' },
    });
    assert.equal(currentAndroid.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'createPayment');

    const removedCod = await request('/create-cod-order', {
      headers: { 'user-agent': 'Mozilla/5.0' },
      body: { orderId: 'order-2' },
    });
    assert.equal(removedCod.status, 404);
    assert.equal(calls.length, 1);
  });
});

test('checkout maintenance blocks creation but leaves verification, status, and webhook available', async () => {
  await withCheckoutServer({ checkoutMaintenance: true }, async ({ request, calls }) => {
    for (const pathname of ['/create-payment']) {
      const blocked = await request(pathname, {
        headers: {
          'x-app-platform': 'android',
          'x-app-version-code': '21',
        },
        body: { orderId: 'order-1' },
      });
      assert.equal(blocked.status, 503);
      assert.equal(blocked.body.code, 'CHECKOUT_MAINTENANCE');
      assert.equal(blocked.body.retryable, false);
    }
    assert.equal(calls.length, 0);

    const removedCod = await request('/create-cod-order', {
      headers: {
        'x-app-platform': 'android',
        'x-app-version-code': '21',
      },
      body: { orderId: 'order-1' },
    });
    assert.equal(removedCod.status, 404);
    assert.equal(calls.length, 0);

    const oldAndroidVerify = await request('/verify-payment', {
      headers: {
        'x-app-platform': 'android',
        'x-app-version-code': '20',
      },
      body: { orderId: 'order-1' },
    });
    assert.equal(oldAndroidVerify.status, 200);
    assert.equal(oldAndroidVerify.body.data.orderId, 'order-1');
    assert.equal(calls[0][0], 'verifyPayment');

    const oldAndroidStatus = await request('/order-1/status', {
      method: 'GET',
      headers: {
        'x-app-platform': 'android',
        'x-app-version-code': '20',
      },
    });
    assert.equal(oldAndroidStatus.status, 200);
    assert.equal(oldAndroidStatus.body.data.orderId, 'order-1');
    assert.equal(calls[1][0], 'getStatus');

    const webhook = await request('/webhook', {
      headers: {
        'x-razorpay-signature': 'signature',
        'x-razorpay-event-id': 'event-1',
      },
      body: { event: 'payment.captured' },
    });
    assert.equal(webhook.status, 200);
    assert.equal(calls[2][0], 'processWebhook');
  });
});
