'use strict';

const PAYMENT_INTENT_COLLECTION = 'payment_intents';
const RAZORPAY_INDEX_COLLECTION = 'razorpay_order_index';
const PAYMENT_INTENT_STATUSES = Object.freeze({
  CREATING: 'CREATING',
  CREATED: 'CREATED',
  FINALIZED: 'FINALIZED',
  FAILED: 'FAILED',
  RECONCILIATION: 'RECONCILIATION',
  COD_PENDING: 'COD_PENDING',
  COD_COLLECTED: 'COD_COLLECTED',
});

function isSafeTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function leaseIsActive(intent, nowMs) {
  return (
    typeof intent.createLeaseToken === 'string' &&
    intent.createLeaseToken !== '' &&
    isSafeTimestamp(intent.createLeaseExpiresAt) &&
    intent.createLeaseExpiresAt > nowMs
  );
}

function withLease(intent, leaseToken, nowMs, leaseDurationMs, nowIso) {
  return {
    ...intent,
    createLeaseToken: leaseToken,
    createLeaseExpiresAt: nowMs + leaseDurationMs,
    updatedAt: nowIso,
  };
}

function clearLease(intent, nowIso) {
  return {
    ...intent,
    createLeaseToken: null,
    createLeaseExpiresAt: null,
    updatedAt: nowIso,
  };
}

function createPaymentIntentRepository({
  firestore,
  collectionName = PAYMENT_INTENT_COLLECTION,
} = {}) {
  if (!firestore || typeof firestore.collection !== 'function' || typeof firestore.runTransaction !== 'function') {
    throw new TypeError('A Firestore instance with collection() and runTransaction() is required');
  }
  if (typeof collectionName !== 'string' || collectionName.trim() === '') {
    throw new TypeError('collectionName must be a non-empty string');
  }

  const collection = firestore.collection(collectionName.trim());

  function documentRef(orderId) {
    return collection.doc(orderId);
  }

  async function readAndUpdate(orderId, update) {
    const ref = documentRef(orderId);
    return firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const intent = snapshot && snapshot.exists ? snapshot.data() : null;
      return update(transaction, ref, intent);
    });
  }

  async function getById(orderId) {
    const snapshot = await documentRef(orderId).get();
    return snapshot && snapshot.exists ? snapshot.data() : null;
  }

  async function claimCreate({
    orderId,
    uid,
    draftHash,
    candidate,
    nowMs,
    leaseDurationMs,
    maxLookupRounds,
  }) {
    if (!candidate || typeof candidate !== 'object') {
      throw new TypeError('candidate intent is required');
    }
    const leaseToken = candidate.createLeaseToken;
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) {
        transaction.set(ref, candidate, { merge: true });
        return { type: 'create', intent: candidate, leaseToken };
      }

      if (intent.uid !== uid || intent.draftHash !== draftHash) {
        return { type: 'conflict', intent };
      }

      if (intent.status === PAYMENT_INTENT_STATUSES.CREATED) {
        return { type: 'created', intent };
      }
      if (intent.status === PAYMENT_INTENT_STATUSES.FINALIZED) {
        return { type: 'finalized', intent };
      }
      if (intent.status === PAYMENT_INTENT_STATUSES.FAILED) {
        return { type: 'failed', intent };
      }
      if (intent.status === PAYMENT_INTENT_STATUSES.RECONCILIATION) {
        return { type: 'reconciliation', intent };
      }
      if (
        intent.status === PAYMENT_INTENT_STATUSES.COD_PENDING ||
        intent.status === PAYMENT_INTENT_STATUSES.COD_COLLECTED
      ) {
        return { type: 'payment_method_conflict', intent };
      }
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_invalid', intent };
      }

      if (leaseIsActive(intent, nowMs)) {
        return {
          type: 'lease_active',
          intent,
          retryAfterMs: intent.createLeaseExpiresAt - nowMs,
        };
      }

      if (intent.createRequestStarted !== true) {
        const next = withLease(intent, leaseToken, nowMs, leaseDurationMs, new Date(nowMs).toISOString());
        transaction.set(ref, next, { merge: true });
        return { type: 'create', intent: next, leaseToken };
      }

      const lookupAttempts = Number.isSafeInteger(intent.lookupAttempts) ? intent.lookupAttempts : 0;
      if (lookupAttempts >= maxLookupRounds) {
        const next = {
          ...clearLease(intent, new Date(nowMs).toISOString()),
          status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
          reconciliationReason: 'CREATING_OUTCOME_UNKNOWN',
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'reconciliation', intent: next };
      }

      if (isSafeTimestamp(intent.nextLookupAt) && intent.nextLookupAt > nowMs) {
        return {
          type: 'retry',
          intent,
          retryAfterMs: intent.nextLookupAt - nowMs,
        };
      }

      const next = withLease(intent, leaseToken, nowMs, leaseDurationMs, new Date(nowMs).toISOString());
      transaction.set(ref, next, { merge: true });
      return { type: 'recovery', intent: next, leaseToken };
    });
  }

  async function markCreateStarted({ orderId, leaseToken, nowMs, leaseDurationMs }) {
    const nowIso = new Date(nowMs).toISOString();
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }
      if (intent.createRequestStarted === true) {
        return { type: 'already_started', intent };
      }

      const next = {
        ...intent,
        createRequestStarted: true,
        createAttempts: (Number.isSafeInteger(intent.createAttempts) ? intent.createAttempts : 0) + 1,
        createLeaseExpiresAt: nowMs + leaseDurationMs,
        updatedAt: nowIso,
      };
      transaction.set(ref, next, { merge: true });
      return { type: 'started', intent: next };
    });
  }

  async function recordCreated({
    orderId,
    leaseToken,
    razorpayOrderId,
    razorpayOrder,
    nowIso,
  }) {
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      const indexRef = razorpayOrderId
        ? firestore.collection(RAZORPAY_INDEX_COLLECTION).doc(razorpayOrderId)
        : null;
      const indexSnap = indexRef ? await transaction.get(indexRef) : null;
      const index = indexSnap && indexSnap.exists ? indexSnap.data() : null;
      if (index && index.orderId && index.orderId !== orderId) {
        const next = {
          ...clearLease(intent, nowIso),
          status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
          reconciliationReason: 'RAZORPAY_ORDER_INDEX_CONFLICT',
          updatedAt: nowIso,
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'reconciliation', intent: next };
      }

      if (intent.status === PAYMENT_INTENT_STATUSES.CREATED) {
        if (intent.razorpayOrderId === razorpayOrderId) {
          if (indexRef) {
            transaction.set(
              indexRef,
              {
                razorpayOrderId,
                orderId,
                uid: intent.uid,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
          return { type: 'created', intent };
        }
        if (intent.razorpayOrderId !== razorpayOrderId) {
          const next = {
            ...intent,
            status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
            reconciliationReason: 'RAZORPAY_ORDER_ID_CONFLICT',
            updatedAt: nowIso,
          };
          transaction.set(ref, next, { merge: true });
          return { type: 'reconciliation', intent: next };
        }
      }

      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }

      if (
        typeof intent.razorpayOrderId === 'string' &&
        intent.razorpayOrderId !== '' &&
        intent.razorpayOrderId !== razorpayOrderId
      ) {
        const next = {
          ...clearLease(intent, nowIso),
          status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
          reconciliationReason: 'RAZORPAY_ORDER_ID_CONFLICT',
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'reconciliation', intent: next };
      }

      const next = {
        ...clearLease(intent, nowIso),
        status: PAYMENT_INTENT_STATUSES.CREATED,
        razorpayOrderId,
        razorpayOrder: razorpayOrder || null,
        createUncertainSince: null,
        updatedAt: nowIso,
      };
      transaction.set(ref, next, { merge: true });
      if (indexRef) {
        transaction.set(
          indexRef,
          {
            razorpayOrderId,
            orderId,
            uid: intent.uid,
            createdAt: intent.createdAt || nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }
      return { type: 'created', intent: next };
    });
  }

  async function recordUncertain({ orderId, leaseToken, error, nowIso }) {
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }

      const next = {
        ...clearLease(intent, nowIso),
        createUncertainSince: intent.createUncertainSince || nowIso,
        lastCreateError: error || null,
      };
      transaction.set(ref, next, { merge: true });
      return { type: 'uncertain', intent: next };
    });
  }

  async function recordFailed({ orderId, leaseToken, error, nowIso }) {
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }

      const next = {
        ...clearLease(intent, nowIso),
        status: PAYMENT_INTENT_STATUSES.FAILED,
        lastCreateError: error || null,
      };
      transaction.set(ref, next, { merge: true });
      return { type: 'failed', intent: next };
    });
  }

  async function recordReconciliation({ orderId, leaseToken, reason, nowIso }) {
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      if (intent.status === PAYMENT_INTENT_STATUSES.RECONCILIATION) {
        return { type: 'reconciliation', intent };
      }
      if (
        intent.status === PAYMENT_INTENT_STATUSES.COD_PENDING ||
        intent.status === PAYMENT_INTENT_STATUSES.COD_COLLECTED
      ) {
        return { type: 'payment_method_conflict', intent };
      }
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }

      const next = {
        ...clearLease(intent, nowIso),
        status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
        reconciliationReason: reason,
      };
      transaction.set(ref, next, { merge: true });
      return { type: 'reconciliation', intent: next };
    });
  }

  async function recordRecoveryResult({
    orderId,
    leaseToken,
    outcome,
    order,
    error,
    nowMs,
    nowIso,
    maxLookupRounds,
    retryAfterMs,
  }) {
    return readAndUpdate(orderId, async (transaction, ref, intent) => {
      if (!intent) return { type: 'not_found' };
      const matchOrderId =
        outcome === 'match' && order && typeof order.id === 'string' ? order.id : null;
      const indexRef = matchOrderId
        ? firestore.collection(RAZORPAY_INDEX_COLLECTION).doc(matchOrderId)
        : null;
      const indexSnap = indexRef ? await transaction.get(indexRef) : null;
      const index = indexSnap && indexSnap.exists ? indexSnap.data() : null;
      if (intent.status !== PAYMENT_INTENT_STATUSES.CREATING) {
        return { type: 'state_changed', intent };
      }
      if (intent.createLeaseToken !== leaseToken) {
        return { type: 'lease_lost', intent };
      }

      if (outcome === 'match') {
        if (!order || typeof order.id !== 'string' || order.id.trim() === '') {
          return { type: 'state_invalid', intent };
        }
        if (index && index.orderId && index.orderId !== orderId) {
          const next = {
            ...clearLease(intent, nowIso),
            status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
            reconciliationReason: 'RAZORPAY_ORDER_INDEX_CONFLICT',
            lastLookupAt: nowIso,
          };
          transaction.set(ref, next, { merge: true });
          return { type: 'reconciliation', intent: next };
        }
        if (
          typeof intent.razorpayOrderId === 'string' &&
          intent.razorpayOrderId !== '' &&
          intent.razorpayOrderId !== order.id
        ) {
          const next = {
            ...clearLease(intent, nowIso),
            status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
            reconciliationReason: 'RAZORPAY_ORDER_ID_CONFLICT',
          };
          transaction.set(ref, next, { merge: true });
          return { type: 'reconciliation', intent: next };
        }

        const next = {
          ...clearLease(intent, nowIso),
          status: PAYMENT_INTENT_STATUSES.CREATED,
          razorpayOrderId: order.id,
          razorpayOrder: order,
          createUncertainSince: null,
          nextLookupAt: null,
          lastLookupAt: nowIso,
          updatedAt: nowIso,
        };
        transaction.set(ref, next, { merge: true });
        if (indexRef) {
          transaction.set(
            indexRef,
            {
              razorpayOrderId: order.id,
              orderId,
              uid: intent.uid,
              createdAt: intent.createdAt || nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
        return { type: 'created', intent: next };
      }

      if (outcome === 'multiple' || outcome === 'mismatch') {
        const next = {
          ...clearLease(intent, nowIso),
          status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
          reconciliationReason:
            outcome === 'multiple' ? 'MULTIPLE_MATCHING_ORDERS' : 'ORDER_VALIDATION_MISMATCH',
          nextLookupAt: null,
          lastLookupAt: nowIso,
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'reconciliation', intent: next };
      }

      if (outcome === 'empty') {
        const lookupAttempts = (Number.isSafeInteger(intent.lookupAttempts) ? intent.lookupAttempts : 0) + 1;
        if (lookupAttempts >= maxLookupRounds) {
          const next = {
            ...clearLease(intent, nowIso),
            status: PAYMENT_INTENT_STATUSES.RECONCILIATION,
            reconciliationReason: 'CREATING_OUTCOME_UNKNOWN',
            lookupAttempts,
            lastLookupAt: nowIso,
            nextLookupAt: null,
          };
          transaction.set(ref, next, { merge: true });
          return { type: 'reconciliation', intent: next };
        }

        const next = {
          ...clearLease(intent, nowIso),
          lookupAttempts,
          lastLookupAt: nowIso,
          nextLookupAt: nowMs + retryAfterMs,
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'retry', intent: next, retryAfterMs };
      }

      if (outcome === 'incomplete') {
        const next = {
          ...clearLease(intent, nowIso),
          lastLookupAt: nowIso,
          lastLookupError: error || null,
          nextLookupAt: nowMs + retryAfterMs,
        };
        transaction.set(ref, next, { merge: true });
        return { type: 'pending', intent: next, retryAfterMs };
      }

      return { type: 'state_invalid', intent };
    });
  }

  return Object.freeze({
    getById,
    claimCreate,
    markCreateStarted,
    recordCreated,
    recordUncertain,
    recordFailed,
    recordReconciliation,
    recordRecoveryResult,
  });
}

module.exports = {
  PAYMENT_INTENT_COLLECTION,
  PAYMENT_INTENT_STATUSES,
  RAZORPAY_INDEX_COLLECTION,
  createPaymentIntentRepository,
  leaseIsActive,
};
