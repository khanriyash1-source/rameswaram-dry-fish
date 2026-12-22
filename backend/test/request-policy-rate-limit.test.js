'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAndroidVersionMiddleware,
  createMaintenanceMiddleware,
} = require('../src/middleware/request-policy');
const { createRateLimiter } = require('../src/middleware/rate-limit');

function runMiddleware(middleware, req) {
  const headers = {};
  const res = {
    statusCode: 200,
    body: undefined,
    headers,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
  };
  let nextCalled = false;
  middleware(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
}

test('android version middleware ignores browser and non-Android clients', () => {
  const middleware = createAndroidVersionMiddleware({
    minVersionCode: 21,
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish',
  });

  for (const headers of [
    { 'user-agent': 'Mozilla/5.0' },
    { 'x-app-platform': 'ios', 'x-app-version-code': '1' },
  ]) {
    const { res, nextCalled } = runMiddleware(middleware, { headers });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
  }
});

test('android version middleware blocks outdated or unidentified Android clients', () => {
  const middleware = createAndroidVersionMiddleware({
    minVersionCode: 21,
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish',
  });

  for (const headers of [
    { 'x-app-platform': 'android', 'x-app-version-code': '20' },
    { 'x-app-platform': 'android' },
    { 'user-agent': 'okhttp/4.12.0' },
  ]) {
    const { res, nextCalled } = runMiddleware(middleware, { headers });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 426);
    assert.equal(res.body.code, 'ANDROID_UPDATE_REQUIRED');
    assert.equal(res.body.minVersionCode, 21);
    assert.equal(
      res.body.playStoreUrl,
      'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish'
    );
  }
});

test('android version middleware allows the configured minimum version and newer', () => {
  const middleware = createAndroidVersionMiddleware({ minVersionCode: 21 });

  for (const version of ['21', '22']) {
    const { res, nextCalled } = runMiddleware(middleware, {
      headers: { 'x-app-platform': 'android', 'x-app-version-code': version },
    });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
  }
});

test('maintenance middleware returns non-retryable 503 only when enabled', () => {
  const disabled = createMaintenanceMiddleware({ isMaintenance: false });
  assert.equal(runMiddleware(disabled, { headers: {} }).nextCalled, true);

  const enabled = createMaintenanceMiddleware({ isMaintenance: true });
  const { res, nextCalled } = runMiddleware(enabled, { headers: {} });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'CHECKOUT_MAINTENANCE');
  assert.equal(res.body.retryable, false);
});

test('rate limiter enforces the window per key and resets after expiry', () => {
  let currentTime = 1_000;
  const limiter = createRateLimiter({
    windowMs: 10_000,
    max: 2,
    code: 'TEST_RATE_LIMITED',
    message: 'Too many test requests',
    now: () => currentTime,
  });

  const makeReq = (uid) => ({ user: { uid } });
  assert.equal(runMiddleware(limiter, makeReq('user-a')).nextCalled, true);
  assert.equal(runMiddleware(limiter, makeReq('user-a')).nextCalled, true);

  const blocked = runMiddleware(limiter, makeReq('user-a'));
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.res.statusCode, 429);
  assert.equal(blocked.res.body.code, 'TEST_RATE_LIMITED');
  assert.equal(blocked.res.body.retryAfterSeconds, 10);
  assert.equal(blocked.res.headers['retry-after'], '10');

  assert.equal(runMiddleware(limiter, makeReq('user-b')).nextCalled, true);

  currentTime += 10_001;
  assert.equal(runMiddleware(limiter, makeReq('user-a')).nextCalled, true);
});

test('rate limiter rejects invalid bounds', () => {
  assert.throws(() => createRateLimiter({ windowMs: 0 }), TypeError);
  assert.throws(() => createRateLimiter({ max: 0 }), TypeError);
});
