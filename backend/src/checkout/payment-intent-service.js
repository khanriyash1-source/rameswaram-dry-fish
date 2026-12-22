'use strict';

const crypto = require('crypto');
const { CheckoutError } = require('./errors');
const { computeDraftHash } = require('./draft-hash');
const { normalizeUid } = require('./draft-validation');

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_CONFIG = Object.freeze({
  leaseDurationMs: 30000,
  maxLookupRounds: 5,
  lookupRetryMs: 15000,
  lookupFailureRetryMs: 5000,
  recoveryWindowMarginSeconds: 120,
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function normalizeCreatePaymentBody(body) {
  if (!isPlainObject(body)) {
    throw new CheckoutError('INVALID_REQUEST', 'Request body must be a JSON object', {
      status: 400,
    });
  }
  rejectUnknownKeys(body, ['orderId', 'draft']);

  if (typeof body.orderId !== 'string' || !UUID_V4_PATTERN.test(body.orderId)) {
    throw new CheckoutError('INVALID_ORDER_ID', 'orderId must be a valid UUID v4', {
      status: 400,
      field: 'orderId',
    });
  }
  if (!isPlainObject(body.draft)) {
    throw new CheckoutError('INVALID_DRAFT', 'draft must be an object', {
      status: 400,
      field: 'draft',
    });
  }
  if (body.draft.paymentMethod !== 'RAZORPAY') {
    throw new CheckoutError('UNSUPPORTED_PAYMENT_METHOD', 'This endpoint only supports RAZORPAY', {
      status: 400,
      field: 'draft.paymentMethod',
    });
  }

  return { orderId: body.orderId, draft: body.draft };
}

function buildReceipt(orderId) {
  return `rdf_${orderId}`;
}

function buildOrderNumber(orderId) {
  return `RDF-${orderId}`;
}

function createLeaseToken() {
  return crypto.randomBytes(32).toString('hex');
}

function validateConfig(config) {
  const merged = { ...DEFAULT_CONFIG, ...(config || {}) };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (!Number.isSafeInteger(merged[key]) || merged[key] <= 0) {
      throw new TypeError(`${key} must be a positive integer`);
    }
  }
  return Object.freeze(merged);
}

function paymentInitData(intent, razorpayKeyId) {
  if (typeof razorpayKeyId !== 'string' || razorpayKeyId.trim() === '') {
    throw new CheckoutError('PAYMENT_INIT_UNAVAILABLE', 'Payment initialization is unavailable', {
      status: 503,
    });
  }
  if (
    !intent ||
    typeof intent.orderId !== 'string' ||
    typeof intent.razorpayOrderId !== 'string' ||
    intent.razorpayOrderId.trim() === '' ||
    !intent.snapshot ||
    !Number.isSafeInteger(intent.snapshot.total)
  ) {
    throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent state is invalid', {
      status: 409,
    });
  }
  return {
    type: 'payment_init',
    data: {
      orderId: intent.orderId,
      razorpayOrderId: intent.razorpayOrderId,
      amount: intent.snapshot.total,
      currency: 'INR',
      keyId: razorpayKeyId,
    },
  };
}

function orderMatchesIntent(order, intent) {
  if (!order || typeof order !== 'object') return false;
  if (typeof order.id !== 'string' || order.id.trim() === '') return false;
  if (order.receipt !== intent.receipt) return false;
  if (!isPlainObject(order.notes)) return false;
  if (order.notes.orderId !== intent.orderId) return false;
  if (order.notes.uid !== intent.uid) return false;
  if (
    !Number.isSafeInteger(order.amount) ||
    order.amount !== intent.snapshot.total
  ) {
    return false;
  }
  if (order.currency !== intent.snapshot.currency) return false;
  return true;
}

function evaluateRecoveredOrders(orders, intent) {
  if (!Array.isArray(orders)) return { outcome: 'incomplete' };
  if (orders.length === 0) return { outcome: 'empty' };

  let matchingOrder = null;
  for (const order of orders) {
    if (!orderMatchesIntent(order, intent)) {
      return { outcome: 'mismatch' };
    }
    if (matchingOrder) {
      return { outcome: 'multiple' };
    }
    matchingOrder = order;
  }
  return { outcome: 'match', order: matchingOrder };
}

function sanitizeCreateMetadata(order) {
  return {
    id: order.id,
    amount: order.amount,
    currency: order.currency,
    receipt: order.receipt,
    status: order.status,
    created_at: order.created_at,
  };
}

function createPaymentIntentService({
  pricingService,
  intentRepository,
  razorpayGateway,
  razorpayKeyId,
  now = () => Date.now(),
  leaseTokenFactory = createLeaseToken,
  config,
} = {}) {
  if (!pricingService || typeof pricingService.priceDraft !== 'function') {
    throw new TypeError('A pricingService with priceDraft() is required');
  }
  if (!intentRepository || typeof intentRepository.claimCreate !== 'function') {
    throw new TypeError('An intentRepository is required');
  }
  if (!razorpayGateway || typeof razorpayGateway.createOrder !== 'function' || typeof razorpayGateway.findOrdersByReceipt !== 'function') {
    throw new TypeError('A razorpayGateway is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  if (typeof leaseTokenFactory !== 'function') throw new TypeError('leaseTokenFactory must be a function');
  const settings = validateConfig(config);

  function throwForNonCreatingState(intent) {
    if (!intent) {
      throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent is unavailable', {
        status: 409,
      });
    }
    if (intent.status === 'CREATED') return paymentInitData(intent, razorpayKeyId);
    if (intent.status === 'FINALIZED') return { type: 'finalized', orderId: intent.orderId };
    if (intent.status === 'FAILED') {
      throw new CheckoutError('INTENT_FAILED', 'Payment intent failed; use a new order ID', {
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
    if (intent.status === 'CREATING') {
      return { type: 'creating', retryAfterMs: settings.lookupFailureRetryMs };
    }
    throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent state is invalid', {
      status: 409,
    });
  }

  function pendingResult(error) {
    return {
      type: 'pending',
      error,
      retryAfterMs: settings.lookupFailureRetryMs,
    };
  }

  function handleWriteResult(result) {
    if (!result) {
      throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent write produced no state', {
        status: 409,
      });
    }
    if (result.type === 'created') return paymentInitData(result.intent, razorpayKeyId);
    if (result.type === 'reconciliation' || result.type === 'order_id_conflict') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Payment requires reconciliation', {
        status: 409,
      });
    }
    if (result.type === 'lease_lost') {
      return { type: 'pending', error: { code: 'INTENT_LEASE_LOST' }, retryAfterMs: settings.lookupFailureRetryMs };
    }
    if (result.type === 'state_changed' || result.type === 'already_started') {
      return throwForNonCreatingState(result.intent);
    }
    return null;
  }

  async function performCreate(intent, leaseToken, orderId, uid) {
    const nowMs = now();
    const started = await intentRepository.markCreateStarted({
      orderId,
      leaseToken,
      nowMs,
      leaseDurationMs: settings.leaseDurationMs,
    });

    if (started.type === 'lease_lost') {
      return { type: 'creating', retryAfterMs: settings.lookupFailureRetryMs };
    }
    if (started.type !== 'started') {
      return throwForNonCreatingState(started.intent);
    }

    const current = started.intent;
    const createResult = await razorpayGateway.createOrder({
      amount: current.snapshot.total,
      currency: current.snapshot.currency,
      receipt: current.receipt,
      notes: { orderId, uid },
    });

    if (!createResult.ok) {
      const error = {
        code: createResult.code || 'RAZORPAY_UNCERTAIN',
        statusCode: createResult.statusCode !== undefined ? createResult.statusCode : null,
      };
      if (createResult.classification === 'definitive') {
        const failed = await intentRepository.recordFailed({
          orderId,
          leaseToken,
          error,
          nowIso: new Date(now()).toISOString(),
        });
        const handled = handleWriteResult(failed);
        if (handled) return handled;
        throw new CheckoutError('INTENT_FAILED', 'Payment intent failed; use a new order ID', {
          status: 409,
        });
      }

      const uncertain = await intentRepository.recordUncertain({
        orderId,
        leaseToken,
        error,
        nowIso: new Date(now()).toISOString(),
      });
      const handled = handleWriteResult(uncertain);
      return handled || pendingResult({ code: 'RAZORPAY_UNCERTAIN' });
    }

    const recorded = await intentRepository.recordCreated({
      orderId,
      leaseToken,
      razorpayOrderId: createResult.order.id,
      razorpayOrder: sanitizeCreateMetadata(createResult.order),
      nowIso: new Date(now()).toISOString(),
    });
    const handled = handleWriteResult(recorded);
    return handled || pendingResult({ code: 'INTENT_PERSISTENCE_FAILED' });
  }

  async function performRecovery(intent, leaseToken, orderId, uid) {
    const createdAtEpochSeconds = Number.isSafeInteger(intent.createdAtEpochSeconds)
      ? intent.createdAtEpochSeconds
      : Math.floor(Date.parse(intent.createdAt) / 1000);
    const lookup = await razorpayGateway.findOrdersByReceipt({
      receipt: intent.receipt,
      from: createdAtEpochSeconds - settings.recoveryWindowMarginSeconds,
      to: createdAtEpochSeconds + settings.recoveryWindowMarginSeconds,
    });

    if (!lookup.ok) {
      const recorded = await intentRepository.recordRecoveryResult({
        orderId,
        leaseToken,
        outcome: 'incomplete',
        error: { code: lookup.code || 'LOOKUP_FAILED' },
        nowMs: now(),
        nowIso: new Date(now()).toISOString(),
        maxLookupRounds: settings.maxLookupRounds,
        retryAfterMs: settings.lookupFailureRetryMs,
      });
      const handled = handleWriteResult(recorded);
      return handled || pendingResult({ code: 'PAYMENT_INIT_PENDING' });
    }

    const evaluation = evaluateRecoveredOrders(lookup.orders, intent);
    const recorded = await intentRepository.recordRecoveryResult({
      orderId,
      leaseToken,
      outcome: evaluation.outcome,
      order: evaluation.order ? {
        ...sanitizeCreateMetadata(evaluation.order),
        id: evaluation.order.id,
        amount: evaluation.order.amount,
        currency: evaluation.order.currency,
        receipt: evaluation.order.receipt,
        notes: evaluation.order.notes,
      } : undefined,
      nowMs: now(),
      nowIso: new Date(now()).toISOString(),
      maxLookupRounds: settings.maxLookupRounds,
      retryAfterMs: settings.lookupRetryMs,
    });

    if (recorded.type === 'retry') {
      return { type: 'creating', retryAfterMs: recorded.retryAfterMs };
    }
    if (recorded.type === 'pending') {
      return { type: 'pending', retryAfterMs: recorded.retryAfterMs };
    }
    const handled = handleWriteResult(recorded);
    return handled || pendingResult({ code: 'PAYMENT_INIT_PENDING' });
  }

  function handleClaim(claim, orderId, uid, fallbackLeaseToken) {
    if (claim.type === 'conflict') {
      throw new CheckoutError('ORDER_ID_CONFLICT', 'Order ID is already used for a different checkout', {
        status: 409,
      });
    }
    if (claim.type === 'payment_method_conflict') {
      throw new CheckoutError('PAYMENT_METHOD_CONFLICT', 'Order is a cash-on-delivery order', {
        status: 409,
      });
    }
    if (claim.type === 'created') {
      return paymentInitData(claim.intent, razorpayKeyId);
    }
    if (claim.type === 'finalized') {
      return { type: 'finalized', orderId: claim.intent.orderId };
    }
    if (claim.type === 'failed') {
      throw new CheckoutError('INTENT_FAILED', 'Payment intent failed; use a new order ID', {
        status: 409,
      });
    }
    if (claim.type === 'reconciliation') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Payment requires reconciliation', {
        status: 409,
      });
    }
    if (claim.type === 'lease_active' || claim.type === 'retry') {
      return { type: 'creating', retryAfterMs: claim.retryAfterMs };
    }
    if (claim.type === 'create') {
      return performCreate(claim.intent, claim.leaseToken || fallbackLeaseToken, orderId, uid);
    }
    if (claim.type === 'recovery') {
      return performRecovery(claim.intent, claim.leaseToken || fallbackLeaseToken, orderId, uid);
    }
    throw new CheckoutError('INTENT_STATE_INVALID', 'Payment intent state is invalid', {
      status: 409,
    });
  }

  async function createPayment({ uid, body } = {}) {
    const normalizedUid = normalizeUid(uid);
    const { orderId, draft } = normalizeCreatePaymentBody(body);
    const draftHash = computeDraftHash({ uid: normalizedUid, draft });

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const leaseToken = leaseTokenFactory();
    if (typeof leaseToken !== 'string' || leaseToken.trim() === '') {
      throw new TypeError('leaseTokenFactory must return a non-empty string');
    }

    const existing = typeof intentRepository.getById === 'function'
      ? await intentRepository.getById(orderId)
      : null;

    if (existing) {
      const claim = await intentRepository.claimCreate({
        orderId,
        uid: normalizedUid,
        draftHash,
        candidate: { createLeaseToken: leaseToken },
        nowMs,
        leaseDurationMs: settings.leaseDurationMs,
        maxLookupRounds: settings.maxLookupRounds,
      });
      return handleClaim(claim, orderId, normalizedUid, leaseToken);
    }

    const priced = await pricingService.priceDraft({ uid: normalizedUid, draft });
    if (priced.draft.paymentMethod !== 'RAZORPAY') {
      throw new CheckoutError('UNSUPPORTED_PAYMENT_METHOD', 'This endpoint only supports RAZORPAY', {
        status: 400,
        field: 'draft.paymentMethod',
      });
    }

    const snapshot = {
      items: priced.pricing.items,
      shippingAddress: priced.draft.shippingAddress,
      notes: priced.draft.notes,
      subtotal: priced.pricing.subtotal,
      deliveryCharge: priced.pricing.deliveryCharge,
      discount: priced.pricing.discount,
      total: priced.pricing.total,
      currency: priced.pricing.currency,
    };

    const candidate = {
      uid: normalizedUid,
      orderId,
      draftHash,
      receipt: buildReceipt(orderId),
      paymentMethod: 'RAZORPAY',
      snapshot,
      orderNumber: buildOrderNumber(orderId),
      status: 'CREATING',
      razorpayOrderId: null,
      createLeaseToken: leaseToken,
      createLeaseExpiresAt: nowMs + settings.leaseDurationMs,
      createRequestStarted: false,
      createAttempts: 0,
      createUncertainSince: null,
      lookupAttempts: 0,
      lastLookupAt: null,
      createdAt: nowIso,
      createdAtEpochSeconds: Math.floor(nowMs / 1000),
      updatedAt: nowIso,
    };

    const claim = await intentRepository.claimCreate({
      orderId,
      uid: normalizedUid,
      draftHash,
      candidate,
      nowMs,
      leaseDurationMs: settings.leaseDurationMs,
      maxLookupRounds: settings.maxLookupRounds,
    });

    return handleClaim(claim, orderId, normalizedUid, leaseToken);
  }

  return Object.freeze({ createPayment });
}

module.exports = {
  DEFAULT_CONFIG,
  UUID_V4_PATTERN,
  buildOrderNumber,
  buildReceipt,
  createLeaseToken,
  createPaymentIntentService,
  evaluateRecoveredOrders,
  normalizeCreatePaymentBody,
  orderMatchesIntent,
};
