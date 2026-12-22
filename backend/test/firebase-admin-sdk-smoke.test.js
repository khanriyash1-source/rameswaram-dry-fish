'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const admin = require('firebase-admin');
const {
  EXPECTED_FIREBASE_PROJECT_ID,
  FIREBASE_ADMIN_APP_NAME,
  createFirebaseAdminManager,
} = require('../src/firebase-admin');

function createTemporaryServiceAccountJson() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return JSON.stringify({
    type: 'service_account',
    project_id: EXPECTED_FIREBASE_PROJECT_ID,
    client_email: 'local-smoke-test@rameswaram-dry-fish.iam.gserviceaccount.com',
    private_key: privateKey,
  });
}

test('installed firebase-admin namespace supports manager fallbacks without network', async () => {
  const existingNamedApp = admin.apps.find((app) => app.name === FIREBASE_ADMIN_APP_NAME);
  assert.equal(existingNamedApp, undefined, 'named test app should not already exist');

  const manager = createFirebaseAdminManager({
    env: {
      FIREBASE_SERVICE_ACCOUNT_JSON: createTemporaryServiceAccountJson(),
    },
  });

  try {
    const first = manager.getServices();
    const second = manager.getServices();

    assert.deepEqual(manager.getStatus(), {
      status: 'ready',
      projectId: EXPECTED_FIREBASE_PROJECT_ID,
    });
    assert.equal(typeof first.auth.verifyIdToken, 'function');
    assert.ok(first.firestore);
    assert.equal(second.auth, first.auth);
    assert.equal(second.firestore, first.firestore);
    assert.equal(first.app, second.app);

    const namedApps = admin.apps.filter((app) => app.name === FIREBASE_ADMIN_APP_NAME);
    assert.equal(namedApps.length, 1);
    assert.equal(first.app, namedApps[0]);
  } finally {
    if (admin.apps.some((app) => app.name === FIREBASE_ADMIN_APP_NAME)) {
      await admin.app(FIREBASE_ADMIN_APP_NAME).delete();
    }
    assert.equal(
      admin.apps.some((app) => app.name === FIREBASE_ADMIN_APP_NAME),
      false
    );
  }
});
