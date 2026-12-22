'use strict';

const express = require('express');
const { getFirebaseAdmin } = require('../firebase-admin');
const { firebaseAuthMiddleware } = require('../middleware/firebase-auth');
const { adminAuthMiddleware: defaultAdminAuthMiddleware } = require('../middleware/admin-auth');
const { createProductRepository } = require('../catalog/product-repository');
const { createCheckoutPricingService } = require('../checkout/checkout-pricing-service');
const { createPaymentIntentRepository } = require('../checkout/payment-intent-repository');
const { createPaymentIntentService } = require('../checkout/payment-intent-service');
const { createRazorpayOrderGateway } = require('../checkout/razorpay-order-gateway');
const { createOrderFinalizationService } = require('../checkout/order-finalization-service');
const { createPaymentVerificationService } = require('../checkout/payment-verification-service');
const { createCodOrderService } = require('../checkout/cod-order-service');
const { createAdminOrderService } = require('../checkout/admin-order-service');
const { createOrderStatusService } = require('../checkout/order-status-service');
const { createWebhookService } = require('../checkout/webhook-service');
const { CheckoutError } = require('../checkout/errors');
const { createMaintenanceMiddleware } = require('../middleware/request-policy');
const { createRateLimiter } = require('../middleware/rate-limit');

function serviceUnavailable(code, message) {
  return new CheckoutError(code, message, { status: 503 });
}

function createDefaultServiceFactory({
  razorpay,
  keyId,
  keySecret,
  webhookSecret,
  unpaidGraceSeconds = 180,
  firestore: injectedFirestore,
  pricingService: injectedPricingService,
  paymentVerificationService: injectedVerificationService,
  orderFinalizationService: injectedFinalizationService,
  webhookService: injectedWebhookService,
} = {}) {
  let service = null;
  return function getService() {
    if (service) return service;
    const firestore = injectedFirestore || getFirebaseAdmin().firestore;
    const productRepository = createProductRepository({ firestore });
    const pricingService =
      injectedPricingService || createCheckoutPricingService({ productRepository });
    const intentRepository = createPaymentIntentRepository({ firestore });
    const razorpayGateway = createRazorpayOrderGateway({ razorpayClient: razorpay });
    const intentService = createPaymentIntentService({
      pricingService,
      intentRepository,
      razorpayGateway,
      razorpayKeyId: keyId,
    });
    const finalizationService =
      injectedFinalizationService || createOrderFinalizationService({ firestore });
    const verificationService =
      injectedVerificationService ||
      (typeof keySecret === 'string' && keySecret.trim() !== ''
        ? createPaymentVerificationService({
            firestore,
            razorpayGateway,
            finalizationService,
            keySecret,
          })
        : null);
    const codOrderService = createCodOrderService({ firestore, pricingService });
    const adminOrderService = createAdminOrderService({ firestore });
    const orderStatusService = verificationService
      ? createOrderStatusService({
          firestore,
          verificationService,
          finalizationService,
          unpaidGraceSeconds,
        })
      : null;
    const webhookService =
      injectedWebhookService ||
      (verificationService &&
      typeof webhookSecret === 'string' &&
      webhookSecret.trim() !== ''
        ? createWebhookService({
            firestore,
            razorpayGateway,
            finalizationService,
            verificationService,
            webhookSecret,
          })
        : null);

    service = {
      createPayment: (args) => intentService.createPayment(args),
      verifyPayment: (args) => {
        if (!verificationService) {
          throw serviceUnavailable(
            'PAYMENT_VERIFICATION_UNAVAILABLE',
            'Payment verification is unavailable'
          );
        }
        return verificationService.verifyPayment(args);
      },
      getStatus: (args) => {
        if (!orderStatusService) {
          throw serviceUnavailable(
            'ORDER_STATUS_UNAVAILABLE',
            'Order status is unavailable'
          );
        }
        return orderStatusService.getStatus(args);
      },
      createCodOrder: (args) => codOrderService.createCodOrder(args),
      collectCodPayment: (args) => codOrderService.collectCodPayment(args),
      updateOrderStatus: (args) => adminOrderService.updateOrderStatus(args),
      processWebhook: (args) => {
        if (!webhookService) {
          throw serviceUnavailable('WEBHOOK_UNAVAILABLE', 'Webhook processing is unavailable');
        }
        return webhookService.processWebhook(args);
      },
    };
    return service;
  };
}

function sendCheckoutError(res, error, fallback = {}) {
  if (error instanceof CheckoutError) {
    const payload = {
      success: false,
      code: error.code,
      message: error.message,
    };
    if (error.field !== undefined) payload.field = error.field;
    if (error.details !== undefined) payload.details = error.details;
    return res.status(error.status).json(payload);
  }
  return res.status(500).json({
    success: false,
    code: fallback.code || 'INTERNAL_ERROR',
    message: fallback.message || 'Payment initialization failed',
  });
}

function requestHeader(req, name) {
  if (!req) return undefined;
  if (typeof req.get === 'function') return req.get(name);
  const headers = req.headers || {};
  const lower = name.toLowerCase();
  return headers[lower] !== undefined ? headers[lower] : headers[name];
}

function getVerifiedUid(req) {
  const uid = req && req.user && req.user.uid;
  return typeof uid === 'string' && uid !== '' ? uid : null;
}

function sendUnauthenticated(res) {
  return res.status(401).json({
    success: false,
    code: 'UNAUTHENTICATED',
    message: 'Invalid or missing authentication token',
  });
}

function resolveService(getService) {
  const service = getService();
  if (!service || typeof service !== 'object') {
    throw new Error('Checkout service is unavailable');
  }
  return service;
}

function createCreatePaymentHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function createPaymentHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);

    try {
      const service = resolveService(getService);
      const result = await service.createPayment({ uid, body: req.body });

      if (result.type === 'payment_init') {
        return res.status(200).json({ success: true, data: result.data });
      }
      if (result.type === 'finalized') {
        return res.status(200).json({
          success: true,
          data: { state: 'FINALIZED', orderId: result.orderId },
        });
      }
      if (result.type === 'creating') {
        return res.status(202).json({
          success: false,
          code: 'INTENT_CREATING',
          message: 'Payment initialization is already in progress',
          retryAfterMs: result.retryAfterMs,
        });
      }
      if (result.type === 'pending') {
        return res.status(503).json({
          success: false,
          code: 'PAYMENT_INIT_PENDING',
          message: 'Payment initialization outcome is pending',
          retryAfterMs: result.retryAfterMs,
        });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Payment initialization failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Payment initialization failed',
      });
    }
  };
}

function createVerifyPaymentHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function verifyPaymentHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);
    try {
      const service = resolveService(getService);
      if (typeof service.verifyPayment !== 'function') {
        throw new Error('verifyPayment is unavailable');
      }
      const result = await service.verifyPayment({ uid, body: req.body });
      if (result && result.type === 'payment_verified') {
        return res.status(200).json({ success: true, data: result.data });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Payment verification failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Payment verification failed',
      });
    }
  };
}

function createOrderStatusHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function orderStatusHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);
    try {
      const service = resolveService(getService);
      if (typeof service.getStatus !== 'function') {
        throw new Error('getStatus is unavailable');
      }
      const orderId = req && req.params ? req.params.orderId : undefined;
      const result = await service.getStatus({ uid, orderId });
      if (result && result.type === 'order_status') {
        return res.status(200).json({ success: true, data: result.data });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Order status lookup failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Order status lookup failed',
      });
    }
  };
}

function createCodOrderHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function codOrderHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);
    try {
      const service = resolveService(getService);
      if (typeof service.createCodOrder !== 'function') {
        throw new Error('createCodOrder is unavailable');
      }
      const result = await service.createCodOrder({ uid, body: req.body });
      if (result && result.type === 'cod_order') {
        return res.status(200).json({ success: true, data: result.data });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Cash on Delivery order creation failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Cash on Delivery order creation failed',
      });
    }
  };
}

function createWebhookHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function webhookHandler(req, res) {
    try {
      const service = resolveService(getService);
      if (typeof service.processWebhook !== 'function') {
        throw new Error('processWebhook is unavailable');
      }
      let body = req.body;
      if (typeof body === 'string' && body.length <= 200000) {
        try {
          body = JSON.parse(body);
        } catch {
          body = null;
        }
      }
      const rawBody =
        req.rawBody !== undefined
          ? req.rawBody
          : Buffer.isBuffer(req.body)
            ? req.body
            : undefined;
      const result = await service.processWebhook({
        rawBody,
        signature: requestHeader(req, 'x-razorpay-signature'),
        eventId: requestHeader(req, 'x-razorpay-event-id'),
        body,
      });
      return res.status(result && result.statusCode ? result.statusCode : 200).json(
        result && result.body
          ? result.body
          : { success: true }
      );
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'WEBHOOK_PROCESSING_FAILED',
        message: 'Webhook processing failed',
      });
    }
  };
}

function createAdminStatusHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function adminStatusHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);
    try {
      const service = resolveService(getService);
      if (typeof service.updateOrderStatus !== 'function') {
        throw new Error('updateOrderStatus is unavailable');
      }
      const orderId = req && req.params ? req.params.orderId : undefined;
      const status = req && req.body && typeof req.body === 'object' ? req.body.status : undefined;
      const result = await service.updateOrderStatus({ adminUid: uid, orderId, status });
      if (result && result.type === 'order_status') {
        return res.status(200).json({ success: true, data: result.data });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Order status update failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Order status update failed',
      });
    }
  };
}

function createAdminCollectCodHandler({ getService }) {
  if (typeof getService !== 'function') {
    throw new TypeError('getService must be a function');
  }

  return async function adminCollectCodHandler(req, res) {
    const uid = getVerifiedUid(req);
    if (!uid) return sendUnauthenticated(res);
    try {
      const service = resolveService(getService);
      if (typeof service.collectCodPayment !== 'function') {
        throw new Error('collectCodPayment is unavailable');
      }
      const orderId = req && req.params ? req.params.orderId : undefined;
      const result = await service.collectCodPayment({ adminUid: uid, orderId });
      if (result && result.type === 'cod_collected') {
        return res.status(200).json({ success: true, data: result.data });
      }
      return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Cash on Delivery collection confirmation failed',
      });
    } catch (error) {
      return sendCheckoutError(res, error, {
        code: 'INTERNAL_ERROR',
        message: 'Cash on Delivery collection confirmation failed',
      });
    }
  };
}

function createCheckoutRouter({
  authMiddleware = firebaseAuthMiddleware,
  adminAuthMiddleware = defaultAdminAuthMiddleware,
  getService,
  razorpay,
  keyId,
  keySecret,
  webhookSecret,
  unpaidGraceSeconds,
  firestore,
  checkoutMaintenance = false,
  clientPolicyMiddleware,
  creationRateLimiter,
} = {}) {
  const resolvedGetService =
    getService ||
    createDefaultServiceFactory({
      razorpay,
      keyId,
      keySecret,
      webhookSecret,
      unpaidGraceSeconds,
      firestore,
    });
  const router = express.Router();
  const creationGuards = [];
  if (typeof clientPolicyMiddleware === 'function') creationGuards.push(clientPolicyMiddleware);
  if (checkoutMaintenance === true) {
    creationGuards.push(createMaintenanceMiddleware({ isMaintenance: true }));
  }
  creationGuards.push(
    creationRateLimiter ||
      createRateLimiter({
        windowMs: 60_000,
        max: 10,
        code: 'CHECKOUT_RATE_LIMITED',
        message: 'Too many checkout attempts. Please try again shortly.',
      })
  );
  router.post(
    '/create-payment',
    authMiddleware,
    ...creationGuards,
    createCreatePaymentHandler({ getService: resolvedGetService })
  );
  router.post(
    '/verify-payment',
    authMiddleware,
    createVerifyPaymentHandler({ getService: resolvedGetService })
  );
  router.post(
    '/create-cod-order',
    authMiddleware,
    ...creationGuards,
    createCodOrderHandler({ getService: resolvedGetService })
  );
  router.get(
    '/:orderId/status',
    authMiddleware,
    createOrderStatusHandler({ getService: resolvedGetService })
  );
  router.post('/webhook', createWebhookHandler({ getService: resolvedGetService }));
  router.patch(
    '/admin/orders/:orderId/status',
    authMiddleware,
    adminAuthMiddleware,
    createAdminStatusHandler({ getService: resolvedGetService })
  );
  router.post(
    '/admin/orders/:orderId/status',
    authMiddleware,
    adminAuthMiddleware,
    createAdminStatusHandler({ getService: resolvedGetService })
  );
  router.post(
    '/admin/orders/:orderId/cod/collect',
    authMiddleware,
    adminAuthMiddleware,
    createAdminCollectCodHandler({ getService: resolvedGetService })
  );
  router.post(
    '/admin/orders/:orderId/collect-cod',
    authMiddleware,
    adminAuthMiddleware,
    createAdminCollectCodHandler({ getService: resolvedGetService })
  );
  return router;
}

module.exports = {
  createCheckoutRouter,
  createCreatePaymentHandler,
  createVerifyPaymentHandler,
  createOrderStatusHandler,
  createCodOrderHandler,
  createWebhookHandler,
  createAdminStatusHandler,
  createAdminCollectCodHandler,
  createDefaultServiceFactory,
  sendCheckoutError,
};
