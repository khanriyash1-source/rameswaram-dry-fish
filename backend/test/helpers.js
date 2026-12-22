'use strict';

const {
  FIREBASE_ADMIN_APP_NAME,
  EXPECTED_FIREBASE_PROJECT_ID,
} = require('../src/firebase-admin');

function validServiceAccountRaw(overrides = {}) {
  return JSON.stringify({
    type: 'service_account',
    project_id: EXPECTED_FIREBASE_PROJECT_ID,
    private_key: '-----BEGIN PRIVATE KEY-----\nTEST-ONLY\n-----END PRIVATE KEY-----\n',
    client_email: 'test@rameswaram-dry-fish.iam.gserviceaccount.com',
    ...overrides,
  });
}

function createMockFirebaseAdmin({ existingApps = [] } = {}) {
  const calls = {
    cert: [],
    initializeApp: [],
    getAuth: [],
    getFirestore: [],
  };
  const firestore = { kind: 'firestore' };
  const auth = {
    verifyIdToken: async () => {
      throw new Error('verifyIdToken not configured for this test');
    },
  };

  const sdk = {
    getApps: () => existingApps,
    credential: {
      cert: (credentials) => {
        calls.cert.push(credentials);
        return { credentials };
      },
    },
    initializeApp: (options, name) => {
      calls.initializeApp.push({ options, name });
      const app = { name, options: { projectId: options.projectId } };
      existingApps.push(app);
      return app;
    },
    getAuth: (app) => {
      calls.getAuth.push(app);
      return auth;
    },
    getFirestore: (app) => {
      calls.getFirestore.push(app);
      return firestore;
    },
  };

  return { sdk, calls, auth, firestore, appName: FIREBASE_ADMIN_APP_NAME };
}

function createMockRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function runMiddleware(middleware, req) {
  const res = createMockRes();
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  return { req, res, nextCalled };
}

module.exports = {
  createMockFirebaseAdmin,
  createMockRes,
  runMiddleware,
  validServiceAccountRaw,
};
