'use strict';

const { EXPECTED_FIREBASE_PROJECT_ID } = require('./config');

const FIREBASE_ADMIN_APP_NAME = 'rameswaram-dry-fish-admin';

class FirebaseAdminUnavailableError extends Error {
  constructor(reason = 'unavailable') {
    super('Firebase Admin is not configured');
    this.name = 'FirebaseAdminUnavailableError';
    this.code = 'FIREBASE_ADMIN_NOT_CONFIGURED';
    this.reason = reason;
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function parseServiceAccountJson(raw) {
  if (!isNonEmptyString(raw)) {
    return { ok: false, reason: 'missing_credentials' };
  }

  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }

  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    return { ok: false, reason: 'invalid_service_account' };
  }
  if (
    credentials.type !== 'service_account' ||
    !isNonEmptyString(credentials.project_id) ||
    !isNonEmptyString(credentials.client_email) ||
    !isNonEmptyString(credentials.private_key)
  ) {
    return { ok: false, reason: 'invalid_service_account' };
  }
  if (credentials.project_id !== EXPECTED_FIREBASE_PROJECT_ID) {
    return { ok: false, reason: 'project_mismatch' };
  }

  return { ok: true, credentials };
}

function createFirebaseAdminManager({ env = process.env, firebaseAdmin = null } = {}) {
  let state = { status: 'uninitialized' };

  function loadSdk() {
    return firebaseAdmin || require('firebase-admin');
  }

  function initialize() {
    if (state.status !== 'uninitialized') return state;

    const parsed = parseServiceAccountJson(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!parsed.ok) {
      state = Object.freeze({ status: 'unavailable', reason: parsed.reason });
      return state;
    }

    if (
      typeof env.FIREBASE_PROJECT_ID === 'string' &&
      env.FIREBASE_PROJECT_ID.trim() !== '' &&
      env.FIREBASE_PROJECT_ID.trim() !== EXPECTED_FIREBASE_PROJECT_ID
    ) {
      state = Object.freeze({ status: 'unavailable', reason: 'project_mismatch' });
      return state;
    }

    try {
      const sdk = loadSdk();
      const existingApps = typeof sdk.getApps === 'function'
        ? sdk.getApps()
        : (Array.isArray(sdk.apps) ? sdk.apps : []);
      let app = existingApps.find(
        (candidate) => candidate && candidate.name === FIREBASE_ADMIN_APP_NAME
      );

      if (app && app.options && app.options.projectId && app.options.projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
        state = Object.freeze({ status: 'unavailable', reason: 'project_mismatch' });
        return state;
      }

      if (!app) {
        if (
          !sdk.credential ||
          typeof sdk.credential.cert !== 'function' ||
          typeof sdk.initializeApp !== 'function'
        ) {
          throw new Error('Firebase Admin SDK is unavailable');
        }
        app = sdk.initializeApp(
          {
            credential: sdk.credential.cert(parsed.credentials),
            projectId: EXPECTED_FIREBASE_PROJECT_ID,
          },
          FIREBASE_ADMIN_APP_NAME
        );
      }

      const auth = typeof sdk.getAuth === 'function' ? sdk.getAuth(app) : sdk.auth(app);
      const firestore = typeof sdk.getFirestore === 'function'
        ? sdk.getFirestore(app)
        : sdk.firestore(app);

      if (!auth || typeof auth.verifyIdToken !== 'function' || !firestore) {
        throw new Error('Firebase Admin clients are unavailable');
      }

      state = Object.freeze({
        status: 'ready',
        app,
        auth,
        firestore,
      });
      return state;
    } catch {
      state = Object.freeze({ status: 'unavailable', reason: 'initialization_failed' });
      return state;
    }
  }

  function getStatus() {
    const current = initialize();
    if (current.status === 'ready') {
      return { status: 'ready', projectId: EXPECTED_FIREBASE_PROJECT_ID };
    }
    return { status: 'unavailable', reason: current.reason };
  }

  function getServices() {
    const current = initialize();
    if (current.status !== 'ready') {
      throw new FirebaseAdminUnavailableError(current.reason);
    }
    return {
      app: current.app,
      auth: current.auth,
      firestore: current.firestore,
    };
  }

  return { getStatus, getServices };
}

const defaultManager = createFirebaseAdminManager();

function getFirebaseAdmin() {
  return defaultManager.getServices();
}

function getFirebaseAdminStatus() {
  return defaultManager.getStatus();
}

function getFirebaseAuth() {
  return getFirebaseAdmin().auth;
}

function getFirestore() {
  return getFirebaseAdmin().firestore;
}

module.exports = {
  EXPECTED_FIREBASE_PROJECT_ID,
  FIREBASE_ADMIN_APP_NAME,
  FirebaseAdminUnavailableError,
  createFirebaseAdminManager,
  firebaseAdminManager: defaultManager,
  getFirebaseAdmin,
  getFirebaseAdminStatus,
  getFirebaseAuth,
  getFirestore,
  parseServiceAccountJson,
};
