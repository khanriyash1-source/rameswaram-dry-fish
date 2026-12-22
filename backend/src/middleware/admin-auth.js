'use strict';

const { loadConfig } = require('../config');

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeAllowList(emails) {
  if (!Array.isArray(emails)) {
    throw new TypeError('adminEmails must be an array');
  }
  const normalized = new Set();
  for (const email of emails) {
    const value = normalizeEmail(email);
    if (value !== '') normalized.add(value);
  }
  return normalized;
}

function sendAuthenticationRequired(res) {
  return res.status(401).json({
    success: false,
    code: 'UNAUTHENTICATED',
    message: 'Authentication required',
  });
}

function sendAdminForbidden(res) {
  return res.status(403).json({
    success: false,
    code: 'ADMIN_FORBIDDEN',
    message: 'Admin access required',
  });
}

function createAdminAuthMiddleware({ adminEmails, getAdminEmails } = {}) {
  let allowList = adminEmails === undefined ? null : normalizeAllowList(adminEmails);

  function resolveAllowList() {
    if (allowList) return allowList;
    try {
      const emails = typeof getAdminEmails === 'function'
        ? getAdminEmails()
        : loadConfig(process.env).adminEmails;
      allowList = normalizeAllowList(emails);
    } catch {
      allowList = new Set();
    }
    return allowList;
  }

  return function adminAuthMiddleware(req, res, next) {
    const user = req && req.user;
    if (
      !user ||
      typeof user !== 'object' ||
      typeof user.uid !== 'string' ||
      user.uid.length === 0
    ) {
      return sendAuthenticationRequired(res);
    }

    const allowedEmails = resolveAllowList();
    const email = normalizeEmail(user.email);
    if (
      allowedEmails.size === 0 ||
      user.email_verified !== true ||
      email === '' ||
      !allowedEmails.has(email)
    ) {
      return sendAdminForbidden(res);
    }

    return next();
  };
}

const adminAuthMiddleware = createAdminAuthMiddleware();

module.exports = {
  adminAuthMiddleware,
  createAdminAuthMiddleware,
  normalizeAllowList,
};
