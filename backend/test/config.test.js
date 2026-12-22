'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ConfigError,
  DEFAULT_CORS_ORIGINS,
  EXPECTED_FIREBASE_PROJECT_ID,
  loadConfig,
} = require('../src/config');

test('loadConfig applies documented safe defaults', () => {
  assert.deepEqual(loadConfig({}), {
    firebaseProjectId: EXPECTED_FIREBASE_PROJECT_ID,
    firebaseServiceAccountJson: null,
    adminEmails: [],
    checkoutMaintenance: false,
    legacyCheckoutMode: 'active',
    minAndroidVersionCode: 0,
    playStoreUrl: '',
    unpaidGraceSeconds: 180,
    corsOrigins: DEFAULT_CORS_ORIGINS,
  });
});

test('loadConfig parses valid values and normalizes admin emails', () => {
  const config = loadConfig({
    FIREBASE_SERVICE_ACCOUNT_JSON: '{"type":"service_account"}',
    FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
    ADMIN_EMAILS: ' Admin@Example.com , second@example.com ',
    CHECKOUT_MAINTENANCE: 'true',
    LEGACY_CHECKOUT_MODE: 'maintenance',
    MIN_ANDROID_VERSION_CODE: '21',
    PLAY_STORE_URL: 'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish',
    UNPAID_GRACE_SECONDS: '300',
    CORS_ORIGINS: 'https://example.com, https://www.example.com, http://localhost:3000',
  });

  assert.equal(config.firebaseServiceAccountJson, '{"type":"service_account"}');
  assert.deepEqual(config.adminEmails, ['admin@example.com', 'second@example.com']);
  assert.equal(config.checkoutMaintenance, true);
  assert.equal(config.legacyCheckoutMode, 'maintenance');
  assert.equal(config.minAndroidVersionCode, 21);
  assert.equal(
    config.playStoreUrl,
    'https://play.google.com/store/apps/details?id=com.rameswaram.dryfish'
  );
  assert.equal(config.unpaidGraceSeconds, 300);
  assert.deepEqual(config.corsOrigins, [
    'https://example.com',
    'https://www.example.com',
    'http://localhost:3000',
  ]);
});

test('loadConfig rejects malformed booleans', () => {
  for (const value of ['', 'yes', '1', 'on', 'truthy']) {
    assert.throws(
      () => loadConfig({ CHECKOUT_MAINTENANCE: value }),
      (error) => error instanceof ConfigError && error.variable === 'CHECKOUT_MAINTENANCE'
    );
  }
});

test('loadConfig rejects malformed integers', () => {
  for (const value of ['', '21abc', '1.5', '-1', '+21', 'abc']) {
    assert.throws(
      () => loadConfig({ MIN_ANDROID_VERSION_CODE: value }),
      (error) => error instanceof ConfigError && error.variable === 'MIN_ANDROID_VERSION_CODE'
    );
  }
  assert.throws(
    () => loadConfig({ UNPAID_GRACE_SECONDS: '0' }),
    (error) => error instanceof ConfigError && error.variable === 'UNPAID_GRACE_SECONDS'
  );
});

test('loadConfig rejects malformed admin email lists', () => {
  for (const value of [
    'admin@example.com,',
    'admin@example.com,,other@example.com',
    'not-an-email',
    'admin@example.com, invalid',
  ]) {
    assert.throws(
      () => loadConfig({ ADMIN_EMAILS: value }),
      (error) => error instanceof ConfigError && error.variable === 'ADMIN_EMAILS'
    );
  }
});

test('loadConfig treats missing or blank admin emails as empty allow-list', () => {
  assert.deepEqual(loadConfig({}).adminEmails, []);
  assert.deepEqual(loadConfig({ ADMIN_EMAILS: '   ' }).adminEmails, []);
});

test('loadConfig rejects unknown checkout modes and wrong project', () => {
  assert.throws(
    () => loadConfig({ LEGACY_CHECKOUT_MODE: 'disabled' }),
    (error) => error instanceof ConfigError && error.variable === 'LEGACY_CHECKOUT_MODE'
  );
  assert.throws(
    () => loadConfig({ FIREBASE_PROJECT_ID: 'some-other-project' }),
    (error) => error instanceof ConfigError && error.variable === 'FIREBASE_PROJECT_ID'
  );
});

test('loadConfig rejects malformed Play Store URL', () => {
  for (const value of ['not a url', 'http://play.google.com/store', 'ftp://example.com']) {
    assert.throws(
      () => loadConfig({ PLAY_STORE_URL: value }),
      (error) => error instanceof ConfigError && error.variable === 'PLAY_STORE_URL'
    );
  }
});

test('loadConfig treats blank CORS_ORIGINS as no browser origins', () => {
  assert.deepEqual(loadConfig({ CORS_ORIGINS: '   ' }).corsOrigins, []);
});

test('loadConfig rejects unsafe or malformed CORS origins', () => {
  for (const value of [
    'http://example.com',
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com?x=1',
    'https://example.com#fragment',
    'https://example.com,',
  ]) {
    assert.throws(
      () => loadConfig({ CORS_ORIGINS: value }),
      (error) => error instanceof ConfigError && error.variable === 'CORS_ORIGINS'
    );
  }
});

test('loadConfig deduplicates and normalizes CORS origins', () => {
  const config = loadConfig({
    CORS_ORIGINS: 'HTTPS://Example.COM, https://example.com, http://localhost:3000',
  });
  assert.deepEqual(config.corsOrigins, ['https://example.com', 'http://localhost:3000']);
});
