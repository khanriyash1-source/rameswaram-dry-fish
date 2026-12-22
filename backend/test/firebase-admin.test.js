'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FIREBASE_ADMIN_APP_NAME,
  FirebaseAdminUnavailableError,
  createFirebaseAdminManager,
  parseServiceAccountJson,
} = require('../src/firebase-admin');
const {
  createMockFirebaseAdmin,
  validServiceAccountRaw,
} = require('./helpers');

test('valid service-account JSON initializes once and exposes Auth and Firestore', () => {
  const mock = createMockFirebaseAdmin();
  const manager = createFirebaseAdminManager({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw() },
    firebaseAdmin: mock.sdk,
  });

  const first = manager.getServices();
  const second = manager.getServices();

  assert.equal(first.app.name, FIREBASE_ADMIN_APP_NAME);
  assert.equal(first.auth, mock.auth);
  assert.equal(first.firestore, mock.firestore);
  assert.equal(second.auth, mock.auth);
  assert.equal(second.firestore, mock.firestore);
  assert.equal(mock.calls.cert.length, 1);
  assert.equal(mock.calls.initializeApp.length, 1);
  assert.equal(mock.calls.initializeApp[0].name, FIREBASE_ADMIN_APP_NAME);
  assert.equal(mock.calls.initializeApp[0].options.projectId, 'rameshwaram-dry-fish');
  assert.deepEqual(manager.getStatus(), {
    status: 'ready',
    projectId: 'rameshwaram-dry-fish',
  });
});

test('repeated initialization reuses an existing named Admin app', () => {
  const existingApp = {
    name: FIREBASE_ADMIN_APP_NAME,
    options: { projectId: 'rameshwaram-dry-fish' },
  };
  const mock = createMockFirebaseAdmin({ existingApps: [existingApp] });
  const manager = createFirebaseAdminManager({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw() },
    firebaseAdmin: mock.sdk,
  });

  const services = manager.getServices();
  manager.getServices();

  assert.equal(services.app, existingApp);
  assert.equal(mock.calls.initializeApp.length, 0);
  assert.equal(mock.calls.cert.length, 0);
});

test('manager supports the installed namespace API using apps/auth/firestore', () => {
  const existingApps = [];
  const calls = { initializeApp: 0, auth: 0, firestore: 0 };
  const app = {
    name: FIREBASE_ADMIN_APP_NAME,
    options: { projectId: 'rameshwaram-dry-fish' },
  };
  const auth = { verifyIdToken: async () => ({ uid: 'test-uid' }) };
  const firestore = { kind: 'firestore' };
  const sdk = {
    apps: existingApps,
    initializeApp: (options, name) => {
      calls.initializeApp += 1;
      assert.equal(name, FIREBASE_ADMIN_APP_NAME);
      assert.equal(options.projectId, 'rameshwaram-dry-fish');
      existingApps.push(app);
      return app;
    },
    credential: {
      cert: (credentials) => ({ credentials }),
    },
    auth: (receivedApp) => {
      calls.auth += 1;
      assert.equal(receivedApp, app);
      return auth;
    },
    firestore: (receivedApp) => {
      calls.firestore += 1;
      assert.equal(receivedApp, app);
      return firestore;
    },
  };
  const manager = createFirebaseAdminManager({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw() },
    firebaseAdmin: sdk,
  });

  const first = manager.getServices();
  const second = manager.getServices();

  assert.equal(first.app, app);
  assert.equal(first.auth, auth);
  assert.equal(first.firestore, firestore);
  assert.equal(second.auth, auth);
  assert.equal(second.firestore, firestore);
  assert.equal(calls.initializeApp, 1);
  assert.equal(calls.auth, 1);
  assert.equal(calls.firestore, 1);
});

test('namespace API reuses an existing named app without initializing', () => {
  const existingApp = {
    name: FIREBASE_ADMIN_APP_NAME,
    options: { projectId: 'rameshwaram-dry-fish' },
  };
  const auth = { verifyIdToken: async () => ({ uid: 'test-uid' }) };
  const firestore = { kind: 'firestore' };
  const sdk = {
    apps: [existingApp],
    initializeApp: () => {
      throw new Error('initializeApp must not be called when the named app exists');
    },
    credential: {
      cert: () => {
        throw new Error('credential.cert must not be called when the named app exists');
      },
    },
    auth: (receivedApp) => {
      assert.equal(receivedApp, existingApp);
      return auth;
    },
    firestore: (receivedApp) => {
      assert.equal(receivedApp, existingApp);
      return firestore;
    },
  };
  const manager = createFirebaseAdminManager({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw() },
    firebaseAdmin: sdk,
  });

  const services = manager.getServices();

  assert.equal(services.app, existingApp);
  assert.equal(services.auth, auth);
  assert.equal(services.firestore, firestore);
});


test('missing service-account configuration is unavailable without initializing', () => {
  const mock = createMockFirebaseAdmin();
  const manager = createFirebaseAdminManager({
    env: {},
    firebaseAdmin: mock.sdk,
  });

  assert.deepEqual(manager.getStatus(), {
    status: 'unavailable',
    reason: 'missing_credentials',
  });
  assert.throws(
    () => manager.getServices(),
    (error) => error instanceof FirebaseAdminUnavailableError &&
      error.code === 'FIREBASE_ADMIN_NOT_CONFIGURED'
  );
  assert.equal(mock.calls.initializeApp.length, 0);
});

test('invalid service-account JSON is unavailable without initializing', () => {
  const mock = createMockFirebaseAdmin();
  const manager = createFirebaseAdminManager({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: '{not-json' },
    firebaseAdmin: mock.sdk,
  });

  assert.deepEqual(manager.getStatus(), {
    status: 'unavailable',
    reason: 'invalid_json',
  });
  assert.throws(
    () => manager.getServices(),
    (error) => error instanceof FirebaseAdminUnavailableError
  );
  assert.equal(mock.calls.initializeApp.length, 0);
});

test('service-account JSON for the wrong Firebase project is rejected', () => {
  const mock = createMockFirebaseAdmin();
  const manager = createFirebaseAdminManager({
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: validServiceAccountRaw({
        project_id: 'some-other-firebase-project',
      }),
    },
    firebaseAdmin: mock.sdk,
  });

  assert.deepEqual(manager.getStatus(), {
    status: 'unavailable',
    reason: 'project_mismatch',
  });
  assert.equal(mock.calls.initializeApp.length, 0);
});

test('parseServiceAccountJson rejects incomplete service-account objects', () => {
  assert.deepEqual(
    parseServiceAccountJson(JSON.stringify({ type: 'service_account', project_id: 'rameshwaram-dry-fish' })),
    { ok: false, reason: 'invalid_service_account' }
  );
});
