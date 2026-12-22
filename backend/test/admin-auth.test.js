'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config');
const {
  createAdminAuthMiddleware,
} = require('../src/middleware/admin-auth');
const { runMiddleware } = require('./helpers');

function makeRequest(user, body = {}) {
  return {
    headers: {},
    body,
    ...(user === undefined ? {} : { user }),
  };
}

test('verified configured admin email is accepted with normalized case and whitespace', async () => {
  const config = loadConfig({
    ADMIN_EMAILS: ' Admin@Example.COM , second@example.com ',
  });
  const middleware = createAdminAuthMiddleware({ adminEmails: config.adminEmails });
  const req = makeRequest({
    uid: 'admin-uid',
    email: 'admin@example.com',
    email_verified: true,
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 200);
  assert.equal(nextCalled, true);
});

test('non-admin email is rejected with 403', async () => {
  const middleware = createAdminAuthMiddleware({
    adminEmails: ['admin@example.com'],
  });
  const req = makeRequest({
    uid: 'customer-uid',
    email: 'customer@example.com',
    email_verified: true,
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'ADMIN_FORBIDDEN');
  assert.equal(nextCalled, false);
});

test('unverified admin email is rejected with 403', async () => {
  const middleware = createAdminAuthMiddleware({
    adminEmails: ['admin@example.com'],
  });
  const req = makeRequest({
    uid: 'admin-uid',
    email: 'admin@example.com',
    email_verified: false,
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'ADMIN_FORBIDDEN');
  assert.equal(nextCalled, false);
});

test('missing or empty ADMIN_EMAILS fails closed', async () => {
  const cases = [
    loadConfig({}).adminEmails,
    [],
    [''],
    ['   '],
  ];

  for (const adminEmails of cases) {
    const middleware = createAdminAuthMiddleware({ adminEmails });
    const req = makeRequest({
      uid: 'admin-uid',
      email: 'admin@example.com',
      email_verified: true,
    });

    const { res, nextCalled } = await runMiddleware(middleware, req);

    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'ADMIN_FORBIDDEN');
    assert.equal(nextCalled, false);
  }
});

test('malformed admin configuration fails closed', async () => {
  const middleware = createAdminAuthMiddleware({
    getAdminEmails: () => {
      throw new Error('malformed ADMIN_EMAILS');
    },
  });
  const req = makeRequest({
    uid: 'admin-uid',
    email: 'admin@example.com',
    email_verified: true,
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

test('request-body email or UID cannot grant admin privileges', async () => {
  const middleware = createAdminAuthMiddleware({
    adminEmails: ['admin@example.com'],
  });
  const req = makeRequest(
    {
      uid: 'customer-uid',
      email: 'customer@example.com',
      email_verified: true,
    },
    {
      uid: 'admin-uid',
      email: 'admin@example.com',
      role: 'ADMIN',
      isAdmin: true,
    }
  );

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'ADMIN_FORBIDDEN');
  assert.equal(nextCalled, false);
});

test('missing authenticated user fails closed even when body carries admin claims', async () => {
  const middleware = createAdminAuthMiddleware({
    adminEmails: ['admin@example.com'],
  });
  const req = makeRequest(undefined, {
    uid: 'admin-uid',
    email: 'admin@example.com',
    email_verified: true,
    role: 'ADMIN',
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
  assert.equal(nextCalled, false);
});
