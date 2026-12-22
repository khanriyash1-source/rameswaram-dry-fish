'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FirebaseAdminUnavailableError,
  createFirebaseAdminManager,
} = require('../src/firebase-admin');
const {
  createFirebaseAuthMiddleware,
} = require('../src/middleware/firebase-auth');
const {
  createMockRes,
  runMiddleware,
  validServiceAccountRaw,
} = require('./helpers');

function makeRequest(overrides = {}) {
  return {
    headers: {},
    body: {},
    ...overrides,
  };
}

function middlewareWithVerifier(verifyIdToken) {
  return createFirebaseAuthMiddleware({
    getFirebaseAdminServices: () => ({
      auth: { verifyIdToken },
      firestore: {},
    }),
  });
}

test('missing Authorization header returns 401', async () => {
  let verifyCalled = false;
  const middleware = middlewareWithVerifier(async () => {
    verifyCalled = true;
  });

  const { res, nextCalled } = await runMiddleware(middleware, makeRequest());

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
  assert.equal(nextCalled, false);
  assert.equal(verifyCalled, false);
});

test('malformed Bearer headers return 401', async () => {
  const headers = [
    '',
    'Bearer',
    'Bearer ',
    'Bearer one two',
    'Basic abc123',
    'Token abc123',
  ];

  for (const authorization of headers) {
    let verifyCalled = false;
    const middleware = middlewareWithVerifier(async () => {
      verifyCalled = true;
    });
    const { res, nextCalled } = await runMiddleware(
      middleware,
      makeRequest({ headers: { authorization } })
    );

    assert.equal(res.statusCode, 401, `header: ${JSON.stringify(authorization)}`);
    assert.equal(nextCalled, false);
    assert.equal(verifyCalled, false);
  }
});

test('invalid token returns 401', async () => {
  const middleware = middlewareWithVerifier(async () => {
    const error = new Error('invalid token');
    error.code = 'auth/invalid-id-token';
    throw error;
  });

  const { res, nextCalled, req } = await runMiddleware(
    middleware,
    makeRequest({ headers: { authorization: 'Bearer invalid-token' } })
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
});

test('expired or revoked tokens return 401 and verify with revocation check', async () => {
  for (const code of ['auth/id-token-expired', 'auth/user-token-revoked']) {
    let receivedToken;
    let receivedCheckRevoked;
    const middleware = middlewareWithVerifier(async (token, checkRevoked) => {
      receivedToken = token;
      receivedCheckRevoked = checkRevoked;
      const error = new Error(code);
      error.code = code;
      throw error;
    });

    const { res, nextCalled } = await runMiddleware(
      middleware,
      makeRequest({ headers: { authorization: 'Bearer old-token' } })
    );

    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
    assert.equal(receivedToken, 'old-token');
    assert.equal(receivedCheckRevoked, true);
  }
});

test('valid token attaches verified decoded user and ignores request body identity', async () => {
  const decoded = {
    uid: 'verified-firebase-uid',
    email: 'customer@example.com',
    email_verified: true,
  };
  let receivedToken;
  let receivedCheckRevoked;
  const middleware = middlewareWithVerifier(async (token, checkRevoked) => {
    receivedToken = token;
    receivedCheckRevoked = checkRevoked;
    return decoded;
  });
  const req = makeRequest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: {
      uid: 'spoofed-body-uid',
      email: 'admin@example.com',
      role: 'ADMIN',
    },
  });

  const { res, nextCalled } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 200);
  assert.equal(nextCalled, true);
  assert.equal(req.user, decoded);
  assert.equal(req.user.uid, 'verified-firebase-uid');
  assert.equal(receivedToken, 'valid-id-token');
  assert.equal(receivedCheckRevoked, true);
});

test('Firebase Admin unavailable returns 503', async () => {
  const middleware = createFirebaseAuthMiddleware({
    getFirebaseAdminServices: () => {
      throw new FirebaseAdminUnavailableError('missing_credentials');
    },
  });

  const { res, nextCalled } = await runMiddleware(
    middleware,
    makeRequest({ headers: { authorization: 'Bearer any-token' } })
  );

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'FIREBASE_ADMIN_NOT_CONFIGURED');
  assert.equal(nextCalled, false);
});

test('actual manager credential failures return 503 at the middleware boundary', async () => {
  const cases = [
    ['missing service-account JSON', {}],
    ['invalid service-account JSON', { FIREBASE_SERVICE_ACCOUNT_JSON: '{not-json' }],
    [
      'wrong project ID',
      {
        FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw({
          project_id: 'some-other-project',
        }),
      },
    ],
  ];

  for (const [label, env] of cases) {
    const manager = createFirebaseAdminManager({ env });
    const middleware = createFirebaseAuthMiddleware({
      getFirebaseAdminServices: () => manager.getServices(),
    });

    const { res, nextCalled } = await runMiddleware(
      middleware,
      makeRequest({ headers: { authorization: 'Bearer fake-token' } })
    );

    assert.equal(res.statusCode, 503, label);
    assert.equal(res.body.code, 'FIREBASE_ADMIN_NOT_CONFIGURED', label);
    assert.equal(nextCalled, false, label);
    assert.equal(manager.getStatus().status, 'unavailable', label);
  }
});

test('middleware reads Authorization through Express req.get', async () => {
  const middleware = middlewareWithVerifier(async (token) => ({
    uid: 'uid-from-req-get',
    tokenSeen: token,
  }));
  const req = makeRequest({
    get: (name) => (name.toLowerCase() === 'authorization' ? 'Bearer from-get' : undefined),
  });

  const { res, nextCalled, req: updatedReq } = await runMiddleware(middleware, req);

  assert.equal(res.statusCode, 200);
  assert.equal(nextCalled, true);
  assert.equal(updatedReq.user.uid, 'uid-from-req-get');
  assert.equal(updatedReq.user.tokenSeen, 'from-get');
});

test('no-auth failure response remains a plain reusable mock response', () => {
  const res = createMockRes();
  assert.equal(res.status(401), res);
});
