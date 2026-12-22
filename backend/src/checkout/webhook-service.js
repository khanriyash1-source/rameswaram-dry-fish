'use strict';

const { CheckoutError } = require('./errors');
const { findIntentByRazorpayOrderId } = require('./intent-lookup');
const { isValidWebhookEventId, verifyWebhookSignature } = require('./payment-signature');
const {
  WEBHOOK_EVENT_COLLECTION,
  docRef,
  snapshotData,
} = require('./order-finalization-service');

const SUPPORTED_EVENTS = new Set([
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
]);
const RAZORPAY_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRazorpayId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    RAZORPAY_ID_PATTERN.test(value)
  );
}

function entityAt(body, group) {
  const payload = body && body.payload;
  if (!payload || !isPlainObject(payload)) return null;
  const wrapper = payload[group];
  if (!wrapper || !isPlainObject(wrapper)) return null;
  return isPlainObject(wrapper.entity) ? wrapper.entity : null;
}

function extractOrderIdHint(body, payment, order) {
  const candidates = [
    payment && payment.notes && payment.notes.orderId,
    order && order.notes && order.notes.orderId,
    payment && payment.receipt,
    order && order.receipt,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.startsWith('rdf_')) {
      return candidate.slice(4);
    }
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }
  return undefined;
}

function createWebhookService({
  firestore,
  razorpayGateway,
  finalizationService,
  verificationService,
  webhookSecret,
  now = () => Date.now(),
} = {}) {
  if (!firestore || typeof firestore.collection !== 'function' || typeof firestore.runTransaction !== 'function') {
    throw new TypeError('A Firestore instance is required');
  }
  if (
    !razorpayGateway ||
    typeof razorpayGateway.fetchOrderPayments !== 'function'
  ) {
    throw new TypeError('A razorpayGateway is required');
  }
  if (
    !finalizationService ||
    typeof finalizationService.finalizeOnlinePayment !== 'function'
  ) {
    throw new TypeError('A finalizationService is required');
  }
  if (
    !verificationService ||
    typeof verificationService.inspectCapturedPayment !== 'function'
  ) {
    throw new TypeError('A verificationService is required');
  }
  if (typeof webhookSecret !== 'string' || webhookSecret.trim() === '') {
    throw new TypeError('webhookSecret is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  function eventRef(eventId) {
    return docRef(firestore, WEBHOOK_EVENT_COLLECTION, eventId);
  }

  async function readEvent(eventId) {
    const snapshot = await eventRef(eventId).get();
    return snapshotData(snapshot);
  }

  async function recordEventOnce(eventId, data) {
    return firestore.runTransaction(async (transaction) => {
      const ref = eventRef(eventId);
      const snapshot = await transaction.get(ref);
      const existing = snapshotData(snapshot);
      if (existing) {
        return { type: 'duplicate', event: existing };
      }
      const event = {
        id: eventId,
        eventId,
        ...data,
      };
      transaction.set(ref, event);
      return { type: 'recorded', event };
    });
  }

  async function recordAnomaly({
    eventId,
    eventType,
    code,
    orderId,
    paymentId,
    razorpayOrderId,
    uid,
  }) {
    const nowIso = new Date(now()).toISOString();
    return recordEventOnce(eventId, {
      eventType,
      status: 'ANOMALY',
      anomalyCode: code,
      orderId: orderId || null,
      uid: uid || null,
      paymentId: paymentId || null,
      razorpayOrderId: razorpayOrderId || null,
      receivedAt: nowIso,
      processedAt: nowIso,
    });
  }

  async function resolvePaymentForOrderPaid({ body, orderId }) {
    const payment = entityAt(body, 'payment');
    if (payment && isRazorpayId(payment.id)) {
      return payment.id;
    }
    const result = await razorpayGateway.fetchOrderPayments(orderId);
    if (!result.ok) {
      throw new CheckoutError('WEBHOOK_PENDING', 'Payment lookup is pending', {
        status: 503,
        details: { retryAfterMs: 5000 },
      });
    }
    const captured = result.payments.find(
      (item) => isPlainObject(item) && item.status === 'captured' && isRazorpayId(item.id)
    );
    if (!captured) {
      throw new CheckoutError('WEBHOOK_PENDING', 'Paid order has no captured payment yet', {
        status: 503,
        details: { retryAfterMs: 5000 },
      });
    }
    return captured.id;
  }

  async function processWebhook({ rawBody, signature, eventId, body } = {}) {
    if (typeof eventId !== 'string' || !isValidWebhookEventId(eventId)) {
      throw new CheckoutError('INVALID_WEBHOOK_EVENT_ID', 'Missing or invalid webhook event ID', {
        status: 400,
      });
    }
    if (
      !rawBody ||
      (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) ||
      !verifyWebhookSignature({ rawBody, signature, webhookSecret })
    ) {
      throw new CheckoutError('INVALID_WEBHOOK_SIGNATURE', 'Invalid webhook signature', {
        status: 400,
      });
    }
    if (!isPlainObject(body)) {
      throw new CheckoutError('INVALID_WEBHOOK_PAYLOAD', 'Invalid webhook payload', {
        status: 400,
      });
    }

    const existing = await readEvent(eventId);
    if (existing) {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            eventId,
            status: 'DUPLICATE',
            eventStatus: existing.status || 'UNKNOWN',
            orderId: existing.orderId || null,
            paymentId: existing.paymentId || null,
          },
        },
      };
    }

    const eventType = body.event;
    if (typeof eventType !== 'string' || eventType.trim() === '') {
      throw new CheckoutError('INVALID_WEBHOOK_PAYLOAD', 'Webhook event type is missing', {
        status: 400,
      });
    }
    if (!SUPPORTED_EVENTS.has(eventType)) {
      const nowIso = new Date(now()).toISOString();
      await recordEventOnce(eventId, {
        eventType,
        status: 'IGNORED',
        orderId: null,
        uid: null,
        paymentId: null,
        razorpayOrderId: null,
        receivedAt: nowIso,
        processedAt: nowIso,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: { eventId, status: 'IGNORED', eventType },
        },
      };
    }

    const payment = entityAt(body, 'payment');
    const order = entityAt(body, 'order');
    const razorpayOrderId =
      (payment && typeof payment.order_id === 'string' && payment.order_id) ||
      (order && typeof order.id === 'string' && order.id) ||
      null;
    if (!isRazorpayId(razorpayOrderId)) {
      throw new CheckoutError('INVALID_WEBHOOK_PAYLOAD', 'Webhook is missing a Razorpay order ID', {
        status: 400,
      });
    }

    const orderIdHint = extractOrderIdHint(body, payment, order);
    const intent = await findIntentByRazorpayOrderId({
      firestore,
      razorpayOrderId,
      orderIdHint,
    });
    if (!intent) {
      await recordAnomaly({
        eventId,
        eventType,
        code: 'INTENT_NOT_FOUND',
        orderId: orderIdHint,
        paymentId: payment && isRazorpayId(payment.id) ? payment.id : null,
        razorpayOrderId,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: { eventId, status: 'ANOMALY', reason: 'INTENT_NOT_FOUND' },
        },
      };
    }

    if (eventType === 'payment.authorized') {
      const nowIso = new Date(now()).toISOString();
      const paymentId = payment && isRazorpayId(payment.id) ? payment.id : null;
      await recordEventOnce(eventId, {
        eventType,
        status: 'AUTHORIZED',
        orderId: intent.orderId,
        uid: intent.uid,
        paymentId,
        razorpayOrderId,
        receivedAt: nowIso,
        processedAt: nowIso,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            eventId,
            status: 'AUTHORIZED',
            orderId: intent.orderId,
            paymentId,
          },
        },
      };
    }

    if (eventType === 'payment.failed') {
      const nowIso = new Date(now()).toISOString();
      const paymentId = payment && isRazorpayId(payment.id) ? payment.id : null;
      await recordEventOnce(eventId, {
        eventType,
        status: 'FAILED',
        orderId: intent.orderId,
        uid: intent.uid,
        paymentId,
        razorpayOrderId,
        failureCode:
          payment && payment.error_code ? String(payment.error_code).slice(0, 80) : null,
        failureDescription:
          payment && payment.error_description
            ? String(payment.error_description).slice(0, 200)
            : null,
        receivedAt: nowIso,
        processedAt: nowIso,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            eventId,
            status: 'FAILED',
            orderId: intent.orderId,
            paymentId,
          },
        },
      };
    }

    let paymentId =
      payment && isRazorpayId(payment.id) ? payment.id : null;
    if (eventType === 'order.paid' && !paymentId) {
      paymentId = await resolvePaymentForOrderPaid({ body, orderId: razorpayOrderId });
    }
    if (!paymentId) {
      await recordAnomaly({
        eventId,
        eventType,
        code: 'PAYMENT_NOT_FOUND',
        orderId: intent.orderId,
        paymentId: null,
        razorpayOrderId,
        uid: intent.uid,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: { eventId, status: 'ANOMALY', reason: 'PAYMENT_NOT_FOUND' },
        },
      };
    }

    try {
      await verificationService.inspectCapturedPayment({ intent, razorpayPaymentId: paymentId });
    } catch (error) {
      if (error instanceof CheckoutError && error.status === 503) throw error;
      const code = error instanceof CheckoutError ? error.code : 'PAYMENT_VERIFICATION_FAILED';
      const reason =
        error instanceof CheckoutError && error.details && error.details.reason
          ? error.details.reason
          : code;
      if (
        error instanceof CheckoutError &&
        error.code === 'PAYMENT_NOT_CAPTURED' &&
        error.details &&
        error.details.retryable
      ) {
        throw new CheckoutError('WEBHOOK_PENDING', 'Payment capture is pending', {
          status: 503,
          details: { retryAfterMs: 5000 },
        });
      }
      await recordAnomaly({
        eventId,
        eventType,
        code: reason,
        orderId: intent.orderId,
        paymentId,
        razorpayOrderId,
        uid: intent.uid,
      });
      return {
        statusCode: 200,
        body: {
          success: true,
          data: { eventId, status: 'ANOMALY', reason },
        },
      };
    }

    const outcome = await finalizationService.finalizeOnlinePayment({
      orderId: intent.orderId,
      paymentId,
      razorpayOrderId,
      webhookEvent: { eventId, eventType },
    });

    if (outcome.type === 'duplicate_webhook') {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            eventId,
            status: 'DUPLICATE',
            eventStatus: outcome.status || 'UNKNOWN',
            orderId: outcome.orderId || intent.orderId,
            paymentId,
          },
        },
      };
    }
    if (outcome.type === 'anomaly') {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            eventId,
            status: 'ANOMALY',
            reason: outcome.code,
            orderId: outcome.orderId || intent.orderId,
            paymentId,
          },
        },
      };
    }

    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          eventId,
          status: 'PROCESSED',
          eventType,
          orderId: intent.orderId,
          paymentId,
          razorpayOrderId,
          orderStatus: outcome.order && outcome.order.status,
        },
      },
    };
  }

  return Object.freeze({ processWebhook });
}

module.exports = {
  createWebhookService,
  extractOrderIdHint,
  SUPPORTED_EVENTS,
};
