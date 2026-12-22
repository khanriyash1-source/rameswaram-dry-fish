'use strict';

function headerValue(req, name) {
  if (!req) return undefined;
  if (typeof req.get === 'function') {
    const value = req.get(name);
    if (value !== undefined) return value;
  }
  const headers = req.headers || {};
  const lower = name.toLowerCase();
  return headers[lower] !== undefined ? headers[lower] : headers[name];
}

function sendPolicyError(res, status, code, message, extra = {}) {
  return res.status(status).json({
    success: false,
    code,
    message,
    ...extra,
  });
}

function createAndroidVersionMiddleware({ minVersionCode = 0, playStoreUrl = '' } = {}) {
  const minimum = Number.isSafeInteger(minVersionCode) && minVersionCode > 0
    ? minVersionCode
    : 0;
  const storeUrl = typeof playStoreUrl === 'string' ? playStoreUrl.trim() : '';

  return function androidVersionMiddleware(req, res, next) {
    if (minimum === 0) return next();

    const platform = String(headerValue(req, 'x-app-platform') || '').trim().toLowerCase();
    const versionRaw = headerValue(req, 'x-app-version-code');
    const userAgent = String(headerValue(req, 'user-agent') || '');
    const explicitNonAndroid = platform !== '' && platform !== 'android';
    const looksLikeAndroid = platform === 'android' ||
      (!explicitNonAndroid && (versionRaw !== undefined || /^okhttp\//i.test(userAgent)));

    if (!looksLikeAndroid) return next();

    const version = typeof versionRaw === 'string' && /^\d+$/.test(versionRaw.trim())
      ? Number(versionRaw.trim())
      : NaN;
    if (Number.isSafeInteger(version) && version >= minimum) return next();

    const extra = { minVersionCode: minimum };
    if (storeUrl !== '') extra.playStoreUrl = storeUrl;
    return sendPolicyError(
      res,
      426,
      'ANDROID_UPDATE_REQUIRED',
      'Please update the app to continue.',
      extra
    );
  };
}

function createMaintenanceMiddleware({
  isMaintenance = false,
  code = 'CHECKOUT_MAINTENANCE',
  message = 'Checkout is temporarily unavailable for maintenance. Please try again later.',
} = {}) {
  const active = isMaintenance === true;
  return function maintenanceMiddleware(req, res, next) {
    if (!active) return next();
    return sendPolicyError(res, 503, code, message, { retryable: false });
  };
}

module.exports = {
  createAndroidVersionMiddleware,
  createMaintenanceMiddleware,
  headerValue,
  sendPolicyError,
};
