'use strict';

const { CheckoutError } = require('./errors');
const { findIntentByRazorpayOrderId, getIntentById } = require('./intent-lookup');
const { verifyPaymentSignature } = require('./payment-signature');
const { UUID_V4_PATTERN } = require('./payment-intent-service');

const MAX_ID_LENGTH = 200;
const RAZORPAY_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRazorpayId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    RAZORPAY_ID_PATTERN.test(value)
  );
}

function rejectUnknownKeys(value, allowedKeys) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      const safeKey = key.replace(/[\u0000-\u001F\u007F]/g, '?').slice(0, 80);
      throw new CheckoutError('UNKNOWN_FIELD', `Unknown field: ${safeKey}`, {
        status: 400,
        field: safeKey,
      });
    }
  }
}

function normalizeVerifyBody(body) {
  if (!isPlainObject(body)) {
    throw new CheckoutError('INVALID_REQUEST', 'Request body must be a JSON object', {
      status: 400,
    });
  }
  rejectUnknownKeys(body, [
    'orderId',
    'razorpay_order_id',
    'razorpay_payment_id',
    'razorpay_signature',
  ]);

  if (
    body.orderId !== undefined &&
    (typeof body.orderId !== 'string' || !UUID_V4_PATTERN.test(body.orderId))
  ) {
    throw new CheckoutError('INVALID_ORDER_ID', 'orderId must be a valid UUID v4', {
      status: 400,
      field: 'orderId',
    });
  }
  if (!isRazorpayId(body.razorpay_order_id)) {
    throw new CheckoutError(
      'INVALID_PAYMENT_SIGNATURE',
      'Payment signature verification failed',
      { status: 400 }
    );
  }
  if (!isRazorpayId(body.razorpay_payment_id)) {
    throw new CheckoutError(
      'INVALID_PAYMENT_SIGNATURE',
      'Payment signature verification failed',
      { status: 400 }
    );
  }
  if (
    typeof body.razorpay_signature !== 'string' ||
    body.razorpay_signature.trim() === ''
  ) {
    throw new CheckoutError(
      'INVALID_PAYMENT_SIGNATURE',
      'Payment signature verification failed',
      { status: 400 }
    );
  }

  return {
    orderId: body.orderId,
    razorpayOrderId: body.razorpay_order_id,
    razorpayPaymentId: body.razorpay_payment_id,
    razorpaySignature: body.razorpay_signature,
  };
}

function paymentMismatchCode(payment, intent) {
  if (!isPlainObject(payment)) return 'INVALID_PAYMENT_RESPONSE';
  if (typeof payment.id !== 'string' || payment.id.trim() === '') {
    return 'INVALID_PAYMENT_RESPONSE';
  }
  if (payment.order_id !== intent.razorpayOrderId) return 'PAYMENT_ORDER_MISMATCH';
  if (!Number.isSafeInteger(payment.amount) || payment.amount !== intent.snapshot.total) {
    return 'PAYMENT_AMOUNT_MISMATCH';
  }
  if (payment.currency !== intent.snapshot.currency) return 'PAYMENT_CURRENCY_MISMATCH';
  if (payment.notes !== undefined) {
    if (!isPlainObject(payment.notes)) return 'PAYMENT_NOTES_MISMATCH';
    if (
      payment.notes.orderId !== undefined &&
      payment.notes.orderId !== intent.orderId
    ) {
      return 'PAYMENT_NOTES_MISMATCH';
    }
    if (payment.notes.uid !== undefined && payment.notes.uid !== intent.uid) {
      return 'PAYMENT_NOTES_MISMATCH';
    }
  }
  return null;
}

function orderMismatchCode(order, intent) {
  if (!isPlainObject(order)) return 'INVALID_ORDER_RESPONSE';
  if (order.id !== intent.razorpayOrderId) return 'RAZORPAY_ORDER_MISMATCH';
  if (!Number.isSafeInteger(order.amount) || order.amount !== intent.snapshot.total) {
    return 'RAZORPAY_AMOUNT_MISMATCH';
  }
  if (order.currency !== intent.snapshot.currency) return 'RAZORPAY_CURRENCY_MISMATCH';
  if (order.receipt !== intent.receipt) return 'RAZORPAY_RECEIPT_MISMATCH';
  if (!isPlainObject(order.notes)) return 'RAZORPAY_NOTES_MISMATCH';
  if (order.notes.orderId !== intent.orderId) return 'RAZORPAY_NOTES_MISMATCH';
  if (order.notes.uid !== intent.uid) return 'RAZORPAY_NOTES_MISMATCH';
  if (order.status === 'failed') return 'RAZORPAY_ORDER_FAILED';
  if (order.amount_paid !== undefined) {
    if (!Number.isSafeInteger(order.amount_paid) || order.amount_paid < 0) {
      return 'RAZORPAY_AMOUNT_PAID_INVALID';
    }
    if (order.amount_paid > intent.snapshot.total) {
      return 'RAZORPAY_AMOUNT_PAID_MISMATCH';
    }
    if (order.status === 'paid' && order.amount_paid !== intent.snapshot.total) {
      return 'RAZORPAY_AMOUNT_PAID_MISMATCH';
    }
  }
  return null;
}

function paymentStatusOf(payment) {
  return isPlainObject(payment) && typeof payment.status === 'string'
    ? payment.status
    : null;
}

function createPaymentVerificationService({
  firestore,
  razorpayGateway,
  finalizationService,
  keySecret,
  now = () => Date.now(),
} = {}) {
  if (!firestore || typeof firestore.collection !== 'function') {
    throw new TypeError('A Firestore instance is required');
  }
  if (
    !razorpayGateway ||
    typeof razorpayGateway.fetchPayment !== 'function' ||
    typeof razorpayGateway.capturePayment !== 'function' ||
    typeof razorpayGateway.fetchOrder !== 'function' ||
    typeof razorpayGateway.fetchOrderPayments !== 'function'
  ) {
    throw new TypeError('A razorpayGateway with payment and order lookup is required');
  }
  if (
    !finalizationService ||
    typeof finalizationService.finalizeOnlinePayment !== 'function' ||
    typeof finalizationService.quarantineOrder !== 'function'
  ) {
    throw new TypeError('A finalizationService is required');
  }
  if (typeof keySecret !== 'string' || keySecret.trim() === '') {
    throw new TypeError('keySecret is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  async function quarantine(intent, code) {
    try {
      await finalizationService.quarantineOrder({ orderId: intent.orderId, code });
    } catch {
      // Reconciliation must remain durable where possible; never mask the
      // original verification failure if the quarantine write also fails.
    }
  }

  async function anomalyError(intent, code, message) {
    await quarantine(intent, code);
    return new CheckoutError('PAYMENT_RECONCILIATION', message || 'Payment requires reconciliation', {
      status: 409,
      details: { reason: code },
    });
  }

  function pendingError(code, message) {
    return new CheckoutError(code || 'PAYMENT_VERIFICATION_PENDING', message || 'Payment verification is pending', {
      status: 503,
      details: { retryAfterMs: 5000 },
    });
  }

  async function loadOwnedIntent({ uid, orderId, razorpayOrderId }) {
    let intent = null;
    if (orderId) {
      intent = await getIntentById(firestore, orderId);
    } else {
      intent = await findIntentByRazorpayOrderId({
        firestore,
        razorpayOrderId,
      });
    }
    if (!intent || intent.uid !== uid) {
      throw new CheckoutError('ORDER_NOT_FOUND', 'Order was not found', { status: 404 });
    }
    if (intent.paymentMethod !== 'RAZORPAY') {
      throw new CheckoutError('PAYMENT_METHOD_CONFLICT', 'Order is not an online payment order', {
        status: 409,
      });
    }
    if (intent.razorpayOrderId !== razorpayOrderId) {
      throw new CheckoutError('PAYMENT_ORDER_MISMATCH', 'Razorpay order does not match this order', {
        status: 409,
      });
    }
    if (intent.status === 'RECONCILIATION') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Payment requires reconciliation', {
        status: 409,
      });
    }
    if (intent.status === 'COD_PENDING' || intent.status === 'COD_COLLECTED') {
      throw new CheckoutError('PAYMENT_METHOD_CONFLICT', 'Order is a cash-on-delivery order', {
        status: 409,
      });
    }
    if (
      !intent.snapshot ||
      !Number.isSafeInteger(intent.snapshot.total) ||
      intent.snapshot.total <= 0 ||
      typeof intent.snapshot.currency !== 'string'
    ) {
      throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent state is invalid', {
        status: 409,
      });
    }
    return intent;
  }

  async function inspectCapturedPayment({ intent, razorpayPaymentId }) {
    const first = await razorpayGateway.fetchPayment(razorpayPaymentId);
    if (!first.ok) {
      if (first.statusCode === 400 || first.statusCode === 404) {
        throw new CheckoutError('PAYMENT_NOT_FOUND', 'Razorpay payment was not found', {
          status: 400,
        });
      }
      throw pendingError('PAYMENT_VERIFICATION_PENDING', 'Payment verification is temporarily unavailable');
    }

    let payment = first.payment;
    if (!isPlainObject(payment) || payment.id !== razorpayPaymentId) {
      throw await anomalyError(intent, 'PAYMENT_ID_MISMATCH', 'Razorpay payment identity does not match');
    }
    let mismatch = paymentMismatchCode(payment, intent);
    if (mismatch) {
      throw await anomalyError(intent, mismatch, 'Razorpay payment does not match this order');
    }

    const initialStatus = paymentStatusOf(payment);
    if (initialStatus === 'authorized') {
      const capture = await razorpayGateway.capturePayment({
        paymentId: razorpayPaymentId,
        amount: intent.snapshot.total,
        currency: intent.snapshot.currency,
      });
      const refreshed = await razorpayGateway.fetchPayment(razorpayPaymentId);
      if (!refreshed.ok) {
        throw pendingError('PAYMENT_CAPTURE_PENDING', 'Payment capture outcome is pending');
      }
      payment = refreshed.payment;
      if (!isPlainObject(payment) || payment.id !== razorpayPaymentId) {
        throw await anomalyError(intent, 'PAYMENT_ID_MISMATCH', 'Razorpay payment identity does not match');
      }
      mismatch = paymentMismatchCode(payment, intent);
      if (mismatch) {
        throw await anomalyError(intent, mismatch, 'Razorpay payment does not match this order');
      }
      if (paymentStatusOf(payment) !== 'captured') {
        throw new CheckoutError('PAYMENT_NOT_CAPTURED', 'Payment has not been captured', {
          status: 409,
          details: {
            razorpayStatus: paymentStatusOf(payment),
            captureCode: capture.ok ? null : capture.code || null,
            retryable: true,
          },
        });
      }
    } else if (initialStatus !== 'captured') {
      throw new CheckoutError('PAYMENT_NOT_CAPTURED', 'Payment has not been captured', {
        status: 409,
        details: { razorpayStatus: initialStatus, retryable: false },
      });
    }

    const orderResult = await razorpayGateway.fetchOrder(intent.razorpayOrderId);
    if (!orderResult.ok) {
      if (orderResult.statusCode === 400 || orderResult.statusCode === 404) {
        throw await anomalyError(intent, 'RAZORPAY_ORDER_NOT_FOUND', 'Razorpay order was not found');
      }
      throw pendingError('PAYMENT_VERIFICATION_PENDING', 'Razorpay order verification is temporarily unavailable');
    }
    const orderCode = orderMismatchCode(orderResult.order, intent);
    if (orderCode) {
      throw await anomalyError(intent, orderCode, 'Razorpay order does not match this order');
    }

    return { payment, order: orderResult.order };
  }

  function finalizedData(intent, outcome) {
    return {
      type: 'payment_verified',
      data: {
        state: 'FINALIZED',
        orderId: intent.orderId,
        razorpayOrderId: intent.razorpayOrderId,
        paymentId: outcome.paymentId,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: outcome.order && outcome.order.status,
        total: intent.snapshot.total,
        currency: intent.snapshot.currency,
        alreadyFinalized: outcome.type === 'idempotent',
        order: outcome.order || null,
      },
    };
  }

  async function verifyPayment({ uid, body } = {}) {
    if (typeof uid !== 'string' || uid.trim() === '') {
      throw new CheckoutError('UNAUTHENTICATED', 'Authentication is required', { status: 401 });
    }
    const normalized = normalizeVerifyBody(body);
    const signatureValid = verifyPaymentSignature({
      razorpayOrderId: normalized.razorpayOrderId,
      razorpayPaymentId: normalized.razorpayPaymentId,
      signature: normalized.razorpaySignature,
      keySecret,
    });
    if (!signatureValid) {
      throw new CheckoutError(
        'INVALID_PAYMENT_SIGNATURE',
        'Payment signature verification failed',
        { status: 400 }
      );
    }

    const intent = await loadOwnedIntent({
      uid,
      orderId: normalized.orderId,
      razorpayOrderId: normalized.razorpayOrderId,
    });

    const sameFinalizedPayment =
      intent.status === 'FINALIZED' &&
      (intent.finalizedPaymentId
        ? intent.finalizedPaymentId === normalized.razorpayPaymentId
        : intent.paymentId === normalized.razorpayPaymentId);

    if (sameFinalizedPayment) {
      const outcome = await finalizationService.finalizeOnlinePayment({
        orderId: intent.orderId,
        paymentId: normalized.razorpayPaymentId,
        razorpayOrderId: normalized.razorpayOrderId,
      });
      if (outcome.type === 'anomaly') {
        throw await anomalyError(intent, outcome.code, 'Payment requires reconciliation');
      }
      return finalizedData(intent, outcome);
    }

    await inspectCapturedPayment({
      intent,
      razorpayPaymentId: normalized.razorpayPaymentId,
    });

    const outcome = await finalizationService.finalizeOnlinePayment({
      orderId: intent.orderId,
      paymentId: normalized.razorpayPaymentId,
      razorpayOrderId: normalized.razorpayOrderId,
    });
    if (outcome.type === 'anomaly') {
      throw await anomalyError(intent, outcome.code, 'Payment requires reconciliation');
    }
    return finalizedData(intent, outcome);
  }

  async function inspectUnpaid({ intent }) {
    if (!intent || intent.status !== 'CREATED') {
      return { ok: false, reason: 'intent_not_unpaid' };
    }
    const orderResult = await razorpayGateway.fetchOrder(intent.razorpayOrderId);
    if (!orderResult.ok) {
      if (orderResult.statusCode === 400 || orderResult.statusCode === 404) {
        return { ok: false, conflict: true, code: 'RAZORPAY_ORDER_NOT_FOUND' };
      }
      return { ok: false, retryable: true, code: 'ORDER_FETCH_FAILED' };
    }
    const orderCode = orderMismatchCode(orderResult.order, intent);
    if (orderCode) return { ok: false, conflict: true, code: orderCode };

    const paymentsResult = await razorpayGateway.fetchOrderPayments(intent.razorpayOrderId);
    if (!paymentsResult.ok) {
      return { ok: false, retryable: true, code: 'ORDER_PAYMENTS_FETCH_FAILED' };
    }
    const payments = paymentsResult.payments;
    const captured = payments.find((payment) => paymentStatusOf(payment) === 'captured');
    if (captured) {
      return {
        ok: true,
        unpaid: false,
        hasCapturedPayment: true,
        capturedPaymentId: typeof captured.id === 'string' ? captured.id : null,
      };
    }
    const authorized = payments.find((payment) => paymentStatusOf(payment) === 'authorized');
    if (authorized) {
      return { ok: true, unpaid: false, hasAuthorizedPayment: true };
    }
    const unresolved = payments.find((payment) => {
      const status = paymentStatusOf(payment);
      return status !== 'failed' && status !== 'refunded';
    });
    if (unresolved) {
      return { ok: true, unpaid: false, hasUnresolvedPayment: true };
    }
    if (orderResult.order.amount_paid !== 0) {
      return { ok: true, unpaid: false, amountPaid: orderResult.order.amount_paid };
    }
    return {
      ok: true,
      unpaid: true,
      orderStatus: orderResult.order.status,
      amountPaid: 0,
      paymentCount: payments.length,
    };
  }

  return Object.freeze({
    inspectCapturedPayment,
    inspectUnpaid,
    verifyPayment,
  });
}

module.exports = {
  createPaymentVerificationService,
  normalizeVerifyBody,
  orderMismatchCode,
  paymentMismatchCode,
};
