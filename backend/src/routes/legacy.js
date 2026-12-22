'use strict';

const crypto = require('crypto');
const express = require('express');
const { FirebaseAdminUnavailableError, getFirebaseAdmin } = require('../firebase-admin');
const { createRateLimiter } = require('../middleware/rate-limit');
const {
  createAndroidVersionMiddleware,
  headerValue,
  sendPolicyError,
} = require('../middleware/request-policy');

const MAX_ORDERS = 2_000;
const MAX_PAYMENT_ORDERS = 2_000;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function normalizeReceipt(value) {
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value.trim())) {
    return value.trim();
  }
  return `receipt_${Date.now()}`;
}

function safelyTrim(value, maxLength = 200) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function nonNegativeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function rememberPaymentOrder(map, orderId, value) {
  if (map.size >= MAX_PAYMENT_ORDERS) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
  map.set(orderId, value);
}

async function defaultVerifyIdToken(token) {
  const services = getFirebaseAdmin();
  return services.auth.verifyIdToken(token, true);
}

function createLegacyRouter({
  config,
  authMiddleware,
  clientPolicyMiddleware,
  razorpay,
  keyId = '',
  keySecret = '',
  webhookSecret = '',
  verifyIdToken = defaultVerifyIdToken,
  orderRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    code: 'ORDER_RATE_LIMITED',
    message: 'Too many order requests. Please try again shortly.',
  }),
  paymentRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    code: 'PAYMENT_RATE_LIMITED',
    message: 'Too many payment requests. Please try again shortly.',
  }),
} = {}) {
  if (!config || typeof config !== 'object') {
    throw new TypeError('config is required');
  }
  if (typeof authMiddleware !== 'function') {
    throw new TypeError('authMiddleware is required');
  }

  const androidVersionMiddleware = clientPolicyMiddleware ||
    createAndroidVersionMiddleware({
      minVersionCode: config.minAndroidVersionCode,
      playStoreUrl: config.playStoreUrl,
    });
  const legacyMode = config.legacyCheckoutMode;
  const paymentConfigured = isNonEmptyString(keyId) && isNonEmptyString(keySecret);
  const orders = [];
  const razorpayOrders = new Map();
  let orderIdCounter = 0;

  function retiredMiddleware(req, res, next) {
    if (legacyMode !== 'retired') return next();
    return sendPolicyError(
      res,
      410,
      'LEGACY_CHECKOUT_RETIRED',
      'This checkout flow has been retired. Please update the app.',
      config.playStoreUrl ? { playStoreUrl: config.playStoreUrl } : {}
    );
  }

  function legacyCreationMiddleware(req, res, next) {
    if (legacyMode === 'maintenance' || config.checkoutMaintenance === true) {
      return sendPolicyError(
        res,
        503,
        'LEGACY_CHECKOUT_MAINTENANCE',
        'Checkout is temporarily unavailable for maintenance. Please try again later.',
        { retryable: false }
      );
    }
    return next();
  }

  function ensurePaymentConfigured(req, res, next) {
    if (paymentConfigured && razorpay) return next();
    return sendPolicyError(
      res,
      503,
      'PAYMENT_SERVICE_UNAVAILABLE',
      'Payment service is temporarily unavailable.'
    );
  }

  const router = express.Router();

  router.post('/auth/google', async (req, res) => {
    const token = req.body && req.body.token;
    if (!isNonEmptyString(token) || token.length > 8192) {
      return res.status(400).json({ success: false, message: 'Token required' });
    }
    try {
      const decoded = await verifyIdToken(token.trim());
      if (!decoded || !isNonEmptyString(decoded.uid)) {
        return res.status(401).json({ success: false, message: 'Invalid or expired token' });
      }
      return res.json({
        success: true,
        data: {
          id: decoded.uid,
          name: safelyTrim(decoded.name, 120),
          email: safelyTrim(decoded.email, 254),
          phone: safelyTrim(decoded.phone_number, 32) || null,
          avatar: safelyTrim(decoded.picture, 2048) || null,
          image: safelyTrim(decoded.picture, 2048) || null,
          role: 'USER',
        },
      });
    } catch (error) {
      if (error instanceof FirebaseAdminUnavailableError) {
        return res.status(503).json({
          success: false,
          code: 'FIREBASE_ADMIN_NOT_CONFIGURED',
          message: 'Authentication service unavailable',
        });
      }
      const code = error && typeof error.code === 'string' ? error.code : '';
      if (code.startsWith('auth/') || /token|jwt|argument/i.test(error && error.message ? error.message : '')) {
        return res.status(401).json({ success: false, message: 'Invalid or expired token' });
      }
      console.error('Google authentication error:', error && error.message ? error.message : 'unknown');
      return res.status(503).json({
        success: false,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Authentication service unavailable',
      });
    }
  });

  router.get('/orders', retiredMiddleware, authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const filteredOrders = orders.filter(
      (order) => order.userId === uid && order.paymentStatus === 'PAID'
    );
    res.json({ success: true, data: filteredOrders });
  });

  router.get('/orders/:id', retiredMiddleware, authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const order = orders.find((item) => item.id === req.params.id && item.userId === uid);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    return res.json({ success: true, data: order });
  });

  router.post(
    '/orders',
    retiredMiddleware,
    authMiddleware,
    androidVersionMiddleware,
    legacyCreationMiddleware,
    orderRateLimiter,
    (req, res) => {
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? req.body
        : null;
      if (!body) return res.status(400).json({ success: false, message: 'Body required' });
      if (body.items !== undefined && !Array.isArray(body.items)) {
        return res.status(400).json({ success: false, message: 'items must be an array' });
      }

      const method = typeof body.paymentMethod === 'string'
        ? body.paymentMethod.trim().toUpperCase()
        : 'RAZORPAY';
      if (method !== 'RAZORPAY' && method !== 'COD') {
        return res.status(400).json({ success: false, message: 'Invalid payment method' });
      }

      if (orders.length >= MAX_ORDERS) orders.shift();
      orderIdCounter++;
      const rawAddr = body.address && typeof body.address === 'object' && !Array.isArray(body.address)
        ? body.address
        : {};
      const address = {
        id: safelyTrim(body.addressId, 120) || safelyTrim(rawAddr.id, 120),
        name: safelyTrim(rawAddr.name, 120),
        phone: safelyTrim(rawAddr.phone, 32),
        street: safelyTrim(rawAddr.street, 300),
        city: safelyTrim(rawAddr.city, 120),
        state: safelyTrim(rawAddr.state, 120),
        pincode: safelyTrim(rawAddr.pincode, 16),
      };

      const now = new Date().toISOString();
      const order = {
        id: `order_${orderIdCounter}`,
        userId: req.user.uid,
        orderNumber: `RDF${String(orderIdCounter).padStart(4, '0')}`,
        items: Array.isArray(body.items) ? body.items : [],
        status: 'PENDING',
        timeline: [
          {
            status: 'PENDING',
            timestamp: now,
            description: 'Order placed successfully',
          },
        ],
        shippingAddress: address,
        paymentMethod: method,
        paymentStatus: 'PENDING',
        subtotal: nonNegativeNumber(body.subtotal),
        deliveryCharge: nonNegativeNumber(body.deliveryCharge),
        discount: nonNegativeNumber(body.discount),
        total: nonNegativeNumber(body.total),
        couponApplied: null,
        notes: safelyTrim(body.notes, 500) || null,
        createdAt: now,
        updatedAt: now,
        estimatedDelivery: null,
      };
      orders.push(order);
      return res.json({ success: true, data: order });
    }
  );

  router.post(
    '/razorpay/create-order',
    retiredMiddleware,
    authMiddleware,
    androidVersionMiddleware,
    legacyCreationMiddleware,
    ensurePaymentConfigured,
    paymentRateLimiter,
    async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const amount = Number(body.amount);
      if (!Number.isSafeInteger(amount) || amount < 100) {
        return res.status(400).json({
          success: false,
          message: 'Amount must be at least 100 paise',
        });
      }

      const uid = req.user.uid;
      const linkedOrderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      let linkedOrder = null;
      if (linkedOrderId !== '') {
        linkedOrder = orders.find(
          (order) => order.id === linkedOrderId && order.userId === uid
        );
        if (!linkedOrder) {
          return res.status(404).json({ success: false, message: 'Order not found' });
        }
        if (linkedOrder.total !== amount) {
          return res.status(400).json({
            success: false,
            code: 'ORDER_AMOUNT_MISMATCH',
            message: 'Amount does not match order total',
          });
        }
      }

      try {
        const options = {
          amount,
          currency: 'INR',
          receipt: normalizeReceipt(body.receipt),
        };
        const order = await razorpay.orders.create(options);
        if (!order || !isNonEmptyString(order.id)) {
          throw new Error('Invalid Razorpay order response');
        }
        const orderAmount = Number(order.amount);
        if (!Number.isSafeInteger(orderAmount) || orderAmount !== amount) {
          throw new Error('Razorpay order amount mismatch');
        }

        rememberPaymentOrder(razorpayOrders, order.id, {
          amount: orderAmount,
          userId: uid,
          orderId: linkedOrder ? linkedOrder.id : null,
          createdAt: Date.now(),
        });
        if (linkedOrder) {
          linkedOrder.paymentOrderId = order.id;
          linkedOrder.updatedAt = new Date().toISOString();
        }

        return res.json({
          success: true,
          data: {
            orderId: order.id,
            amount: orderAmount,
            currency: order.currency || 'INR',
            keyId,
          },
        });
      } catch (error) {
        console.error('Legacy Razorpay create-order error:', error && error.message ? error.message : 'unknown');
        return res.status(502).json({
          success: false,
          code: 'PAYMENT_INIT_FAILED',
          message: 'Failed to create payment order',
        });
      }
    }
  );

  router.post('/razorpay/verify-payment', authMiddleware, ensurePaymentConfigured, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const razorpayOrderId = body.razorpay_order_id;
    const razorpayPaymentId = body.razorpay_payment_id;
    const razorpaySignature = body.razorpay_signature;
    if (
      !isNonEmptyString(razorpayOrderId) ||
      !isNonEmptyString(razorpayPaymentId) ||
      !isNonEmptyString(razorpaySignature)
    ) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PAYMENT_VERIFICATION',
        message: 'Payment verification details are incomplete',
      });
    }

    const originalOrder = razorpayOrders.get(razorpayOrderId);
    if (!originalOrder || originalOrder.userId !== req.user.uid) {
      return res.status(404).json({ success: false, message: 'Payment order not found' });
    }

    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest('hex');
    if (!safeEqual(expectedSignature, razorpaySignature)) {
      return res.status(400).json({ success: false, message: 'Invalid signature' });
    }

    try {
      const payment = await razorpay.payments.fetch(razorpayPaymentId);
      if (
        !payment ||
        payment.order_id !== razorpayOrderId ||
        payment.status !== 'captured' ||
        Number(payment.amount) !== originalOrder.amount ||
        (payment.currency !== undefined && payment.currency !== 'INR')
      ) {
        return res.status(400).json({
          success: false,
          code: 'PAYMENT_NOT_VERIFIED',
          message: 'Payment could not be verified',
        });
      }
      return res.json({
        success: true,
        message: 'Payment verified successfully',
        data: payment.id,
      });
    } catch (error) {
      console.error('Legacy Razorpay verify error:', error && error.message ? error.message : 'unknown');
      return res.status(502).json({
        success: false,
        code: 'PAYMENT_VERIFICATION_FAILED',
        message: 'Verification failed',
      });
    }
  });

  router.post('/razorpay/webhook', async (req, res) => {
    if (!isNonEmptyString(webhookSecret)) {
      return res.status(503).json({
        success: false,
        code: 'WEBHOOK_NOT_CONFIGURED',
        message: 'Webhook service unavailable',
      });
    }
    const signature = headerValue(req, 'x-razorpay-signature');
    if (!isNonEmptyString(signature)) {
      return res.status(400).json({ success: false, message: 'Invalid signature' });
    }

    const rawBody = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.from(typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {}), 'utf8');
    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');
    if (!safeEqual(expectedSignature, signature)) {
      return res.status(400).json({ success: false, message: 'Invalid signature' });
    }

    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const payment = body.payload && body.payload.payment && body.payload.payment.entity;
      if (
        body.event === 'payment.captured' &&
        payment &&
        isNonEmptyString(payment.order_id) &&
        isNonEmptyString(payment.id)
      ) {
        const originalOrder = razorpayOrders.get(payment.order_id);
        if (
          originalOrder &&
          Number(payment.amount) === originalOrder.amount &&
          (payment.status === undefined || payment.status === 'captured') &&
          (payment.currency === undefined || payment.currency === 'INR')
        ) {
          const existingOrder = orders.find(
            (order) =>
              order.paymentOrderId === payment.order_id &&
              order.userId === originalOrder.userId
          );
          if (existingOrder && existingOrder.paymentStatus !== 'PAID') {
            existingOrder.paymentStatus = 'PAID';
            existingOrder.paymentId = payment.id;
            existingOrder.updatedAt = new Date().toISOString();
          }
        }
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('Legacy webhook error:', error && error.message ? error.message : 'unknown');
      return res.status(500).json({ success: false, message: 'Webhook error' });
    }
  });

  return router;
}

module.exports = {
  createLegacyRouter,
  defaultVerifyIdToken,
  safeEqual,
};
