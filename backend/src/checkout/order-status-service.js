'use strict';

const { CheckoutError } = require('./errors');
const { getIntentById } = require('./intent-lookup');
const {
  ORDER_ANOMALY_COLLECTION,
  PAYMENT_INTENT_COLLECTION,
  docRef,
  snapshotData,
} = require('./order-finalization-service');
const { UUID_V4_PATTERN } = require('./payment-intent-service');

const DEFAULT_UNPAID_GRACE_SECONDS = 180;

function createOrderStatusService({
  firestore,
  verificationService,
  finalizationService,
  unpaidGraceSeconds = DEFAULT_UNPAID_GRACE_SECONDS,
  now = () => Date.now(),
} = {}) {
  if (!firestore || typeof firestore.collection !== 'function' || typeof firestore.runTransaction !== 'function') {
    throw new TypeError('A Firestore instance is required');
  }
  if (!verificationService || typeof verificationService.inspectUnpaid !== 'function') {
    throw new TypeError('A verificationService with inspectUnpaid() is required');
  }
  if (!finalizationService || typeof finalizationService.quarantineOrder !== 'function') {
    throw new TypeError('A finalizationService is required');
  }
  if (!Number.isSafeInteger(unpaidGraceSeconds) || unpaidGraceSeconds <= 0) {
    throw new TypeError('unpaidGraceSeconds must be a positive integer');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const graceMs = unpaidGraceSeconds * 1000;

  async function readOrderMirrors(uid, orderId) {
    const [customerSnap, adminSnap] = await Promise.all([
      docRef(firestore, `users/${uid}/orders`, orderId).get(),
      docRef(firestore, 'all_orders', orderId).get(),
    ]);
    return {
      customer: snapshotData(customerSnap),
      admin: snapshotData(adminSnap),
    };
  }

  function mirrorStatus({ customer, admin }, fallback) {
    if (admin && typeof admin.status === 'string') return admin.status;
    if (customer && typeof customer.status === 'string') return customer.status;
    return fallback;
  }

  async function finalizedData(intent) {
    const mirrors = await readOrderMirrors(intent.uid, intent.orderId);
    return {
      state: 'FINALIZED',
      orderId: intent.orderId,
      intentStatus: intent.status,
      paymentMethod: intent.paymentMethod,
      paymentStatus: 'PAID',
      orderStatus: mirrorStatus(mirrors, 'CONFIRMED'),
      total: intent.snapshot.total,
      currency: intent.snapshot.currency,
      finalizedPaymentId: intent.finalizedPaymentId || intent.paymentId || null,
      finalizedAt: intent.finalizedAt || null,
      order: mirrors.customer || mirrors.admin || null,
    };
  }

  async function reconciliationData(intent) {
    const anomalySnap = await docRef(
      firestore,
      ORDER_ANOMALY_COLLECTION,
      intent.orderId
    ).get();
    const anomaly = snapshotData(anomalySnap);
    return {
      state: 'RECONCILIATION',
      orderId: intent.orderId,
      intentStatus: intent.status,
      paymentMethod: intent.paymentMethod,
      paymentStatus: 'RECONCILIATION',
      orderStatus: null,
      reason: intent.reconciliationReason || (anomaly && anomaly.code) || null,
      total: intent.snapshot.total,
      currency: intent.snapshot.currency,
      retryable: false,
    };
  }

  function failedData(intent) {
    return {
      state: 'FAILED',
      orderId: intent.orderId,
      intentStatus: intent.status,
      paymentMethod: intent.paymentMethod,
      paymentStatus: 'FAILED',
      orderStatus: null,
      reason: intent.failureReason || 'PAYMENT_FAILED',
      total: intent.snapshot.total,
      currency: intent.snapshot.currency,
      retryable: false,
    };
  }

  async function codData(intent) {
    const mirrors = await readOrderMirrors(intent.uid, intent.orderId);
    const collected = intent.status === 'COD_COLLECTED';
    return {
      state: collected ? 'COD_COLLECTED' : 'COD_PENDING',
      orderId: intent.orderId,
      intentStatus: intent.status,
      paymentMethod: 'COD',
      paymentStatus: collected ? 'PAID' : 'PENDING',
      orderStatus: mirrorStatus(mirrors, collected ? 'CONFIRMED' : 'PENDING'),
      codStatus: collected ? 'COLLECTED' : 'PENDING',
      total: intent.snapshot.total,
      currency: intent.snapshot.currency,
      collectedAt: intent.collectedAt || null,
      order: mirrors.customer || mirrors.admin || null,
    };
  }

  async function observeUnpaid(intent, nowMs) {
    const nowIso = new Date(nowMs).toISOString();
    const ref = docRef(firestore, PAYMENT_INTENT_COLLECTION, intent.orderId);
    return firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const current = snapshotData(snapshot);
      if (!current || current.status !== 'CREATED') {
        return { type: 'state_changed', intent: current };
      }
      if (current.paymentMethod !== 'RAZORPAY') {
        return { type: 'state_changed', intent: current };
      }
      const observedMs = Date.parse(current.unpaidObservedAt || '');
      if (!Number.isFinite(observedMs)) {
        transaction.set(
          ref,
          {
            unpaidObservedAt: nowIso,
            unpaidObservationCount: 1,
            lastStatusCheckAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        return {
          type: 'pending',
          retryAfterMs: graceMs,
          remainingMs: graceMs,
          intent: { ...current, unpaidObservedAt: nowIso },
        };
      }
      if (nowMs - observedMs >= graceMs) {
        const count = Number.isSafeInteger(current.unpaidObservationCount)
          ? current.unpaidObservationCount
          : 1;
        const expired = {
          ...current,
          status: 'FAILED',
          failureReason: 'UNPAID_GRACE_EXPIRED',
          failedAt: nowIso,
          unpaidGraceExpired: true,
          unpaidObservationCount: count + 1,
          lastStatusCheckAt: nowIso,
          updatedAt: nowIso,
        };
        transaction.set(ref, expired, { merge: true });
        return { type: 'failed', intent: expired };
      }
      const remainingMs = Math.max(0, graceMs - (nowMs - observedMs));
      const count = Number.isSafeInteger(current.unpaidObservationCount)
        ? current.unpaidObservationCount
        : 1;
      transaction.set(
        ref,
        {
          unpaidObservationCount: count + 1,
          lastStatusCheckAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      return {
        type: 'pending',
        retryAfterMs: remainingMs,
        remainingMs,
        intent: current,
      };
    });
  }

  function stateChangedData(intent) {
    if (!intent) {
      return {
        state: 'FAILED',
        orderId: null,
        paymentStatus: 'FAILED',
        retryable: false,
      };
    }
    if (intent.status === 'FINALIZED') return finalizedData(intent);
    if (intent.status === 'FAILED') return failedData(intent);
    if (intent.status === 'RECONCILIATION') return reconciliationData(intent);
    if (intent.status === 'COD_PENDING' || intent.status === 'COD_COLLECTED') {
      return codData(intent);
    }
    return {
      state: 'PENDING',
      orderId: intent.orderId,
      intentStatus: intent.status,
      paymentMethod: intent.paymentMethod,
      paymentStatus: 'PENDING',
      orderStatus: null,
      total: intent.snapshot && intent.snapshot.total,
      currency: intent.snapshot && intent.snapshot.currency,
      retryAfterMs: 5000,
      retryable: true,
    };
  }

  async function getStatus({ uid, orderId } = {}) {
    if (typeof uid !== 'string' || uid.trim() === '') {
      throw new CheckoutError('UNAUTHENTICATED', 'Authentication is required', { status: 401 });
    }
    if (typeof orderId !== 'string' || !UUID_V4_PATTERN.test(orderId)) {
      throw new CheckoutError('INVALID_ORDER_ID', 'orderId must be a valid UUID v4', {
        status: 400,
        field: 'orderId',
      });
    }
    const intent = await getIntentById(firestore, orderId);
    if (!intent || intent.uid !== uid) {
      throw new CheckoutError('ORDER_NOT_FOUND', 'Order was not found', { status: 404 });
    }

    let data;
    if (intent.status === 'FINALIZED') {
      data = await finalizedData(intent);
    } else if (intent.status === 'RECONCILIATION') {
      data = await reconciliationData(intent);
    } else if (intent.status === 'FAILED') {
      data = failedData(intent);
    } else if (intent.paymentMethod === 'COD') {
      data = await codData(intent);
    } else if (intent.status !== 'CREATED' && intent.status !== 'CREATING') {
      data = {
        state: 'PENDING',
        orderId: intent.orderId,
        intentStatus: intent.status,
        paymentMethod: intent.paymentMethod,
        paymentStatus: 'PENDING',
        orderStatus: null,
        total: intent.snapshot.total,
        currency: intent.snapshot.currency,
        retryAfterMs: 5000,
        retryable: true,
      };
    } else if (intent.status === 'CREATING') {
      data = {
        state: 'PENDING',
        orderId: intent.orderId,
        intentStatus: intent.status,
        paymentMethod: intent.paymentMethod,
        paymentStatus: 'PENDING',
        orderStatus: null,
        total: intent.snapshot.total,
        currency: intent.snapshot.currency,
        retryAfterMs: 5000,
        retryable: true,
      };
    } else {
      const inspection = await verificationService.inspectUnpaid({ intent });
      if (!inspection.ok) {
        if (inspection.conflict) {
          await finalizationService.quarantineOrder({
            orderId: intent.orderId,
            code: inspection.code || 'PAYMENT_RECONCILIATION',
          });
          const updated = await getIntentById(firestore, orderId);
          data = await reconciliationData(updated || intent);
        } else {
          data = {
            state: 'PENDING',
            orderId: intent.orderId,
            intentStatus: intent.status,
            paymentMethod: intent.paymentMethod,
            paymentStatus: 'PENDING',
            orderStatus: null,
            total: intent.snapshot.total,
            currency: intent.snapshot.currency,
            retryAfterMs: 5000,
            retryable: true,
          };
        }
      } else if (inspection.hasCapturedPayment) {
        data = {
          state: 'PAYMENT_CAPTURED',
          orderId: intent.orderId,
          intentStatus: intent.status,
          paymentMethod: intent.paymentMethod,
          paymentStatus: 'CAPTURED_PENDING_VERIFICATION',
          orderStatus: null,
          capturedPaymentId: inspection.capturedPaymentId,
          action: 'VERIFY_PAYMENT',
          total: intent.snapshot.total,
          currency: intent.snapshot.currency,
          retryable: false,
        };
      } else if (inspection.hasAuthorizedPayment) {
        data = {
          state: 'PAYMENT_AUTHORIZED',
          orderId: intent.orderId,
          intentStatus: intent.status,
          paymentMethod: intent.paymentMethod,
          paymentStatus: 'AUTHORIZED_PENDING_CAPTURE',
          orderStatus: null,
          action: 'VERIFY_PAYMENT',
          total: intent.snapshot.total,
          currency: intent.snapshot.currency,
          retryable: false,
        };
      } else if (!inspection.unpaid) {
        data = {
          state: 'PENDING',
          orderId: intent.orderId,
          intentStatus: intent.status,
          paymentMethod: intent.paymentMethod,
          paymentStatus: 'PENDING',
          orderStatus: null,
          total: intent.snapshot.total,
          currency: intent.snapshot.currency,
          retryAfterMs: 5000,
          retryable: true,
        };
      } else {
        const observation = await observeUnpaid(intent, now());
        if (observation.type === 'failed') {
          data = failedData(observation.intent);
        } else if (observation.type === 'pending') {
          data = {
            state: 'PENDING',
            orderId: intent.orderId,
            intentStatus: intent.status,
            paymentMethod: intent.paymentMethod,
            paymentStatus: 'PENDING',
            orderStatus: null,
            total: intent.snapshot.total,
            currency: intent.snapshot.currency,
            retryAfterMs: observation.retryAfterMs,
            unpaidGraceSeconds,
            retryable: true,
          };
        } else {
          data = await stateChangedData(observation.intent);
        }
      }
    }

    return { type: 'order_status', data };
  }

  return Object.freeze({ getStatus });
}

module.exports = {
  DEFAULT_UNPAID_GRACE_SECONDS,
  createOrderStatusService,
};
