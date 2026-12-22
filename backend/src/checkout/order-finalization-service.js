'use strict';

const {
  ORDER_STATUSES,
  buildOnlineOrderDocument,
  isPlainObject,
  validateOnlineOrderDocument,
} = require('./order-documents');

const PAYMENT_INTENT_COLLECTION = 'payment_intents';
const ORDER_ANOMALY_COLLECTION = 'order_anomalies';
const WEBHOOK_EVENT_COLLECTION = 'webhook_events';
const RAZORPAY_INDEX_COLLECTION = 'razorpay_order_index';

function docRef(firestore, collectionPath, id) {
  return firestore.collection(collectionPath).doc(id);
}

function snapshotExists(snapshot) {
  return Boolean(snapshot && snapshot.exists);
}

function snapshotData(snapshot) {
  return snapshotExists(snapshot) ? snapshot.data() : null;
}

function isValidCounterEvent(doc, expected) {
  if (!isPlainObject(doc)) return false;
  if (doc.orderId !== expected.orderId) return false;
  if (doc.uid !== expected.uid) return false;
  if (doc.type !== expected.type) return false;
  if (expected.type === 'ORDER_COUNT' && doc.delta !== 1) return false;
  if (expected.type === 'TOTAL_SPENT' && doc.amount !== expected.total) return false;
  return true;
}

function readUserCounters(userDoc) {
  if (!isPlainObject(userDoc)) {
    return { ok: true, orderCount: 0, totalSpent: 0 };
  }
  const orderCount = userDoc.orderCount === undefined ? 0 : userDoc.orderCount;
  const totalSpent = userDoc.totalSpent === undefined ? 0 : userDoc.totalSpent;
  if (!Number.isSafeInteger(orderCount) || orderCount < 0) {
    return { ok: false, code: 'USER_ORDER_COUNT_INVALID' };
  }
  if (!Number.isSafeInteger(totalSpent) || totalSpent < 0) {
    return { ok: false, code: 'USER_TOTAL_SPENT_INVALID' };
  }
  return { ok: true, orderCount, totalSpent };
}

function chooseMirrorSource(customer, admin) {
  if (!customer) return admin || null;
  if (!admin) return customer || null;
  const rank = {
    PENDING: 0,
    CONFIRMED: 1,
    PROCESSING: 2,
    SHIPPED: 3,
    DELIVERED: 4,
    CANCELLED: 5,
    RETURNED: 6,
  };
  const customerRank = ORDER_STATUSES.includes(customer.status) ? rank[customer.status] : -1;
  const adminRank = ORDER_STATUSES.includes(admin.status) ? rank[admin.status] : -1;
  return adminRank > customerRank ? admin : customer;
}

function anomalyObserved(intent, customer, admin) {
  return {
    paymentMethod: intent.paymentMethod || null,
    status: intent.status || null,
    razorpayOrderId: intent.razorpayOrderId || null,
    finalizedPaymentId: intent.finalizedPaymentId || null,
    customerExists: Boolean(customer),
    adminExists: Boolean(admin),
    customerStatus: customer && customer.status !== undefined ? customer.status : null,
    adminStatus: admin && admin.status !== undefined ? admin.status : null,
    customerPaymentStatus:
      customer && customer.paymentStatus !== undefined ? customer.paymentStatus : null,
    adminPaymentStatus:
      admin && admin.paymentStatus !== undefined ? admin.paymentStatus : null,
    customerPaymentId:
      customer && typeof customer.paymentId === 'string' ? customer.paymentId : null,
    adminPaymentId: admin && typeof admin.paymentId === 'string' ? admin.paymentId : null,
  };
}

function createOrderFinalizationService({ firestore, now = () => Date.now() } = {}) {
  if (
    !firestore ||
    typeof firestore.collection !== 'function' ||
    typeof firestore.runTransaction !== 'function'
  ) {
    throw new TypeError('A Firestore instance with collection() and runTransaction() is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  async function finalizeOnlinePayment({
    orderId,
    paymentId,
    razorpayOrderId,
    webhookEvent,
  } = {}) {
    if (typeof orderId !== 'string' || orderId.trim() === '') {
      throw new TypeError('orderId is required');
    }
    if (typeof paymentId !== 'string' || paymentId.trim() === '') {
      throw new TypeError('paymentId is required');
    }
    if (typeof razorpayOrderId !== 'string' || razorpayOrderId.trim() === '') {
      throw new TypeError('razorpayOrderId is required');
    }

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const intentRef = docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId);

    return firestore.runTransaction(async (transaction) => {
      const intentSnap = await transaction.get(intentRef);
      const intent = snapshotData(intentSnap);

      let webhookRef = null;
      let existingWebhook = null;
      if (webhookEvent && typeof webhookEvent === 'object') {
        if (typeof webhookEvent.eventId !== 'string' || webhookEvent.eventId.trim() === '') {
          throw new TypeError('webhookEvent.eventId is required');
        }
        webhookRef = docRef(firestore, WEBHOOK_EVENT_COLLECTION, webhookEvent.eventId);
        const webhookSnap = await transaction.get(webhookRef);
        existingWebhook = snapshotData(webhookSnap);
        if (existingWebhook) {
          return {
            type: 'duplicate_webhook',
            status: existingWebhook.status || 'PROCESSED',
            orderId: existingWebhook.orderId || orderId,
          };
        }
      }

      if (!intent) {
        if (webhookRef) {
          transaction.set(webhookRef, {
            id: webhookEvent.eventId,
            eventId: webhookEvent.eventId,
            eventType: webhookEvent.eventType || 'unknown',
            status: 'ANOMALY',
            anomalyCode: 'INTENT_NOT_FOUND',
            orderId: null,
            paymentId: null,
            razorpayOrderId,
            receivedAt: nowIso,
            processedAt: nowIso,
          });
        }
        return { type: 'anomaly', code: 'INTENT_NOT_FOUND', orderId: null };
      }

      if (intent.paymentMethod !== 'RAZORPAY') {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'PAYMENT_METHOD_CONFLICT',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      if (intent.razorpayOrderId !== razorpayOrderId) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'RAZORPAY_ORDER_ID_CONFLICT',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      if (
        intent.status === 'RECONCILIATION' ||
        intent.status === 'COD_PENDING' ||
        intent.status === 'COD_COLLECTED'
      ) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: intent.reconciliationReason || 'PAYMENT_RECONCILIATION',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      if (
        intent.status !== 'CREATING' &&
        intent.status !== 'CREATED' &&
        intent.status !== 'FINALIZED' &&
        intent.status !== 'FAILED'
      ) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'INTENT_STATE_INVALID',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      if (
        intent.status === 'FINALIZED' &&
        intent.finalizedPaymentId &&
        intent.finalizedPaymentId !== paymentId
      ) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'PAYMENT_ID_CONFLICT',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      if (
        intent.status === 'FINALIZED' &&
        !intent.finalizedPaymentId &&
        intent.paymentId !== paymentId
      ) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'PAYMENT_ID_CONFLICT',
          customer: null,
          admin: null,
          nowIso,
        });
      }

      const customerRef = docRef(firestore, `users/${intent.uid}/orders`, orderId);
      const adminRef = docRef(firestore, 'all_orders', orderId);
      const userRef = docRef(firestore, 'users', intent.uid);
      const countEventRef = docRef(
        firestore,
        `users/${intent.uid}/counter_events`,
        `count__${orderId}`
      );
      const spendEventRef = docRef(
        firestore,
        `users/${intent.uid}/counter_events`,
        `spend__${orderId}`
      );

      const customerSnap = await transaction.get(customerRef);
      const adminSnap = await transaction.get(adminRef);
      const userSnap = await transaction.get(userRef);
      const countSnap = await transaction.get(countEventRef);
      const spendSnap = await transaction.get(spendEventRef);

      const customer = snapshotData(customerSnap);
      const admin = snapshotData(adminSnap);
      const userDoc = snapshotData(userSnap);
      const countEvent = snapshotData(countSnap);
      const spendEvent = snapshotData(spendSnap);

      if (customer) {
        const validation = validateOnlineOrderDocument(customer, intent, {
          paymentId,
          razorpayOrderId,
        });
        if (!validation.ok) {
          return finishAnomaly(transaction, {
            intent,
            intentRef,
            webhookRef,
            webhookEvent,
            code: validation.code,
            customer,
            admin,
            nowIso,
          });
        }
      }
      if (admin) {
        const validation = validateOnlineOrderDocument(admin, intent, {
          paymentId,
          razorpayOrderId,
        });
        if (!validation.ok) {
          return finishAnomaly(transaction, {
            intent,
            intentRef,
            webhookRef,
            webhookEvent,
            code: validation.code,
            customer,
            admin,
            nowIso,
          });
        }
      }

      const countExpected = {
        orderId,
        uid: intent.uid,
        type: 'ORDER_COUNT',
      };
      const spendExpected = {
        orderId,
        uid: intent.uid,
        type: 'TOTAL_SPENT',
        total: intent.snapshot.total,
      };
      if (countEvent && !isValidCounterEvent(countEvent, countExpected)) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'COUNTER_EVENT_CONFLICT',
          customer,
          admin,
          nowIso,
        });
      }
      if (spendEvent && !isValidCounterEvent(spendEvent, spendExpected)) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: 'COUNTER_EVENT_CONFLICT',
          customer,
          admin,
          nowIso,
        });
      }

      const counters = readUserCounters(userDoc);
      if (!counters.ok) {
        return finishAnomaly(transaction, {
          intent,
          intentRef,
          webhookRef,
          webhookEvent,
          code: counters.code,
          customer,
          admin,
          nowIso,
        });
      }

      const finalizedAt =
        intent.status === 'FINALIZED' && typeof intent.finalizedAt === 'string'
          ? intent.finalizedAt
          : nowIso;
      const source = chooseMirrorSource(customer, admin);
      const finalOrder = buildOnlineOrderDocument({
        intent,
        paymentId,
        razorpayOrderId,
        existingCustomer: source,
        existingAdmin: null,
        finalizedAt,
      });

      const needCount = !countEvent;
      const needSpend = !spendEvent;
      if (needCount) {
        transaction.set(countEventRef, {
          id: `count__${orderId}`,
          orderId,
          uid: intent.uid,
          type: 'ORDER_COUNT',
          delta: 1,
          paymentMethod: 'RAZORPAY',
          source: 'ONLINE_PAYMENT',
          appliedAt: nowIso,
        });
      }
      if (needSpend) {
        transaction.set(spendEventRef, {
          id: `spend__${orderId}`,
          orderId,
          uid: intent.uid,
          type: 'TOTAL_SPENT',
          amount: intent.snapshot.total,
          paymentMethod: 'RAZORPAY',
          source: 'ONLINE_PAYMENT',
          appliedAt: nowIso,
        });
      }
      if (needCount || needSpend) {
        transaction.set(
          userRef,
          {
            orderCount: counters.orderCount + (needCount ? 1 : 0),
            totalSpent: counters.totalSpent + (needSpend ? intent.snapshot.total : 0),
          },
          { merge: true }
        );
      }

      transaction.set(customerRef, finalOrder);
      transaction.set(adminRef, finalOrder);
      transaction.set(
        intentRef,
        {
          ...intent,
          status: 'FINALIZED',
          finalizedPaymentId: paymentId,
          finalizedRazorpayOrderId: razorpayOrderId,
          finalizedAt,
          reconciliationReason: null,
          updatedAt: finalizedAt,
        },
        { merge: true }
      );

      if (webhookRef) {
        transaction.set(webhookRef, {
          id: webhookEvent.eventId,
          eventId: webhookEvent.eventId,
          eventType: webhookEvent.eventType || 'unknown',
          status: 'PROCESSED',
          orderId,
          uid: intent.uid,
          paymentId,
          razorpayOrderId,
          receivedAt: nowIso,
          processedAt: nowIso,
        });
      }

      return {
        type:
          intent.status === 'FINALIZED' && intent.finalizedPaymentId === paymentId
            ? 'idempotent'
            : 'finalized',
        orderId,
        paymentId,
        razorpayOrderId,
        order: finalOrder,
        countersApplied: { orderCount: needCount, totalSpent: needSpend },
      };
    });
  }

  function finishAnomaly(
    transaction,
    { intent, intentRef, webhookRef, webhookEvent, code, customer, admin, nowIso }
  ) {
    const anomalyRef = docRef(firestore, ORDER_ANOMALY_COLLECTION, intent.orderId);
    transaction.set(
      anomalyRef,
      {
        id: intent.orderId,
        orderId: intent.orderId,
        uid: intent.uid,
        code,
        status: 'OPEN',
        observed: anomalyObserved(intent, customer, admin),
        detectedAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    transaction.set(
      intentRef,
      {
        status: 'RECONCILIATION',
        reconciliationReason: code,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    if (webhookRef) {
      transaction.set(webhookRef, {
        id: webhookEvent.eventId,
        eventId: webhookEvent.eventId,
        eventType: webhookEvent.eventType || 'unknown',
        status: 'ANOMALY',
        anomalyCode: code,
        orderId: intent.orderId,
        uid: intent.uid,
        paymentId: null,
        razorpayOrderId: intent.razorpayOrderId || null,
        receivedAt: nowIso,
        processedAt: nowIso,
      });
    }
    return {
      type: 'anomaly',
      code,
      orderId: intent.orderId,
      paymentId: null,
    };
  }

  async function quarantineOrder({ orderId, code } = {}) {
    if (typeof orderId !== 'string' || orderId.trim() === '') {
      throw new TypeError('orderId is required');
    }
    if (typeof code !== 'string' || code.trim() === '') {
      throw new TypeError('code is required');
    }
    const nowIso = new Date(now()).toISOString();
    const intentRef = docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId);
    return firestore.runTransaction(async (transaction) => {
      const intentSnap = await transaction.get(intentRef);
      const intent = snapshotData(intentSnap);
      if (!intent) return { type: 'not_found', orderId };
      const customerRef = docRef(firestore, `users/${intent.uid}/orders`, orderId);
      const adminRef = docRef(firestore, 'all_orders', orderId);
      const customerSnap = await transaction.get(customerRef);
      const adminSnap = await transaction.get(adminRef);
      const customer = snapshotData(customerSnap);
      const admin = snapshotData(adminSnap);
      finishAnomaly(transaction, {
        intent,
        intentRef,
        webhookRef: null,
        webhookEvent: null,
        code,
        customer,
        admin,
        nowIso,
      });
      return {
        type: 'anomaly',
        code,
        orderId,
        paymentId: null,
      };
    });
  }

  return Object.freeze({ finalizeOnlinePayment, quarantineOrder });
}

module.exports = {
  ORDER_ANOMALY_COLLECTION,
  PAYMENT_INTENT_COLLECTION,
  RAZORPAY_INDEX_COLLECTION,
  WEBHOOK_EVENT_COLLECTION,
  chooseMirrorSource,
  createOrderFinalizationService,
  docRef,
  isValidCounterEvent,
  readUserCounters,
  snapshotData,
  snapshotExists,
};
