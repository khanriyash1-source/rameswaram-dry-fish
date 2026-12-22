'use strict';

const EXPECTED_FIREBASE_PROJECT_ID = 'rameshwaram-dry-fish';
const LEGACY_CHECKOUT_MODES = Object.freeze(['active', 'maintenance', 'retired']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_CORS_ORIGINS = Object.freeze([
  'https://rameswaramdryfish.com',
  'https://www.rameswaramdryfish.com',
]);
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const DEFAULTS = Object.freeze({
  firebaseProjectId: EXPECTED_FIREBASE_PROJECT_ID,
  firebaseServiceAccountJson: null,
  adminEmails: Object.freeze([]),
  checkoutMaintenance: false,
  legacyCheckoutMode: 'active',
  minAndroidVersionCode: 0,
  playStoreUrl: '',
  unpaidGraceSeconds: 180,
  corsOrigins: DEFAULT_CORS_ORIGINS,
});

class ConfigError extends Error {
  constructor(variable, reason) {
    super(`Invalid configuration for ${variable}: ${reason}`);
    this.name = 'ConfigError';
    this.code = 'INVALID_CONFIG';
    this.variable = variable;
  }
}

function readString(env, name) {
  const raw = env[name];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new ConfigError(name, 'must be a string');
  }
  return raw;
}

function parseBoolean(env, name, defaultValue) {
  const raw = readString(env, name);
  if (raw === undefined) return defaultValue;
  const value = raw.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ConfigError(name, 'must be "true" or "false"');
}

function parseInteger(env, name, { defaultValue, min }) {
  const raw = readString(env, name);
  if (raw === undefined) return defaultValue;
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    throw new ConfigError(name, 'must be a non-negative integer');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new ConfigError(name, 'must be a safe integer');
  }
  if (parsed < min) {
    throw new ConfigError(name, `must be at least ${min}`);
  }
  return parsed;
}

function parseAdminEmails(raw) {
  if (raw === undefined) return DEFAULTS.adminEmails;
  if (typeof raw !== 'string') {
    throw new ConfigError('ADMIN_EMAILS', 'must be a comma-separated string');
  }
  if (raw.trim() === '') return DEFAULTS.adminEmails;

  const entries = raw.split(',').map((entry) => entry.trim().toLowerCase());
  if (entries.some((entry) => entry === '')) {
    throw new ConfigError('ADMIN_EMAILS', 'must not contain empty entries');
  }
  if (entries.some((entry) => !EMAIL_PATTERN.test(entry))) {
    throw new ConfigError('ADMIN_EMAILS', 'must contain valid email addresses only');
  }
  return Object.freeze([...new Set(entries)]);
}

function parseFirebaseProjectId(env) {
  const raw = readString(env, 'FIREBASE_PROJECT_ID');
  if (raw === undefined) return DEFAULTS.firebaseProjectId;
  const value = raw.trim();
  if (value === '') {
    throw new ConfigError('FIREBASE_PROJECT_ID', 'must not be empty when set');
  }
  if (value !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new ConfigError('FIREBASE_PROJECT_ID', `must be "${EXPECTED_FIREBASE_PROJECT_ID}"`);
  }
  return value;
}

function parseServiceAccountJson(env) {
  const raw = readString(env, 'FIREBASE_SERVICE_ACCOUNT_JSON');
  if (raw === undefined || raw.trim() === '') return DEFAULTS.firebaseServiceAccountJson;
  return raw;
}

function parseLegacyCheckoutMode(env) {
  const raw = readString(env, 'LEGACY_CHECKOUT_MODE');
  if (raw === undefined) return DEFAULTS.legacyCheckoutMode;
  const value = raw.trim();
  if (!LEGACY_CHECKOUT_MODES.includes(value)) {
    throw new ConfigError('LEGACY_CHECKOUT_MODE', `must be one of: ${LEGACY_CHECKOUT_MODES.join(', ')}`);
  }
  return value;
}

function parsePlayStoreUrl(env) {
  const raw = readString(env, 'PLAY_STORE_URL');
  if (raw === undefined) return DEFAULTS.playStoreUrl;
  const value = raw.trim();
  if (value === '') return DEFAULTS.playStoreUrl;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError('PLAY_STORE_URL', 'must be a valid URL');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname === '') {
    throw new ConfigError('PLAY_STORE_URL', 'must be an https URL');
  }
  return value;
}

function parseCorsOrigins(env) {
  const raw = readString(env, 'CORS_ORIGINS');
  if (raw === undefined) return DEFAULTS.corsOrigins;
  if (raw.trim() === '') return Object.freeze([]);

  const origins = raw.split(',').map((entry) => entry.trim());
  if (origins.some((entry) => entry === '')) {
    throw new ConfigError('CORS_ORIGINS', 'must not contain empty entries');
  }

  const normalized = [];
  for (const entry of origins) {
    let parsed;
    try {
      parsed = new URL(entry);
    } catch {
      throw new ConfigError('CORS_ORIGINS', 'must contain valid origins');
    }
    const secure = parsed.protocol === 'https:';
    const localHttp = parsed.protocol === 'http:' && LOCAL_HOSTNAMES.has(parsed.hostname);
    if ((!secure && !localHttp) || parsed.origin === 'null') {
      throw new ConfigError('CORS_ORIGINS', 'entries must be https origins (http is allowed for localhost only)');
    }
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new ConfigError('CORS_ORIGINS', 'entries must contain only scheme, host, and optional port');
    }
    normalized.push(parsed.origin);
  }
  return Object.freeze([...new Set(normalized)]);
}

function loadConfig(env = process.env) {
  if (!env || typeof env !== 'object') {
    throw new ConfigError('environment', 'must be an object');
  }

  return Object.freeze({
    firebaseProjectId: parseFirebaseProjectId(env),
    firebaseServiceAccountJson: parseServiceAccountJson(env),
    adminEmails: parseAdminEmails(readString(env, 'ADMIN_EMAILS')),
    checkoutMaintenance: parseBoolean(env, 'CHECKOUT_MAINTENANCE', DEFAULTS.checkoutMaintenance),
    legacyCheckoutMode: parseLegacyCheckoutMode(env),
    minAndroidVersionCode: parseInteger(env, 'MIN_ANDROID_VERSION_CODE', {
      defaultValue: DEFAULTS.minAndroidVersionCode,
      min: 0,
    }),
    playStoreUrl: parsePlayStoreUrl(env),
    unpaidGraceSeconds: parseInteger(env, 'UNPAID_GRACE_SECONDS', {
      defaultValue: DEFAULTS.unpaidGraceSeconds,
      min: 1,
    }),
    corsOrigins: parseCorsOrigins(env),
  });
}

module.exports = {
  ConfigError,
  DEFAULTS,
  DEFAULT_CORS_ORIGINS,
  EXPECTED_FIREBASE_PROJECT_ID,
  LEGACY_CHECKOUT_MODES,
  loadConfig,
  parseAdminEmails,
  parseCorsOrigins,
};
