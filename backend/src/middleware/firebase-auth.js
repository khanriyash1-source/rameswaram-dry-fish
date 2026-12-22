'use strict';

const {
  FirebaseAdminUnavailableError,
  getFirebaseAdmin,
} = require('../firebase-admin');

function extractBearerToken(req) {
  const headers = req && req.headers ? req.headers : {};
  let header;
  if (req && typeof req.get === 'function') {
    header = req.get('authorization');
  }
  if (header === undefined) {
    header = headers.authorization !== undefined ? headers.authorization : headers.Authorization;
  }
  if (typeof header !== 'string') return null;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

function sendFirebaseUnavailable(res) {
  return res.status(503).json({
    success: false,
    code: 'FIREBASE_ADMIN_NOT_CONFIGURED',
    message: 'Authentication service unavailable',
  });
}

function sendUnauthorized(res) {
  return res.status(401).json({
    success: false,
    code: 'UNAUTHENTICATED',
    message: 'Invalid or missing authentication token',
  });
}

function createFirebaseAuthMiddleware({ getFirebaseAdminServices = getFirebaseAdmin } = {}) {
  return async function firebaseAuthMiddleware(req, res, next) {
    let services;
    try {
      services = getFirebaseAdminServices();
    } catch (error) {
      if (error instanceof FirebaseAdminUnavailableError) {
        return sendFirebaseUnavailable(res);
      }
      return res.status(503).json({
        success: false,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Authentication service unavailable',
      });
    }

    if (!services || !services.auth || typeof services.auth.verifyIdToken !== 'function') {
      return sendFirebaseUnavailable(res);
    }

    const token = extractBearerToken(req);
    if (!token) {
      return sendUnauthorized(res);
    }

    let decoded;
    try {
      decoded = await services.auth.verifyIdToken(token, true);
    } catch {
      return sendUnauthorized(res);
    }

    if (!decoded || typeof decoded.uid !== 'string' || decoded.uid.length === 0) {
      return sendUnauthorized(res);
    }

    req.user = decoded;
    return next();
  };
}

const firebaseAuthMiddleware = createFirebaseAuthMiddleware();

module.exports = {
  createFirebaseAuthMiddleware,
  firebaseAuthMiddleware,
  extractBearerToken,
};
