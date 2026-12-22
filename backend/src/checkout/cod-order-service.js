'use strict';

const { CheckoutError } = require('./errors');
const { computeDraftHash } = require('./draft-hash');
const { normalizeUid } = require('./draft-validation');
const {
  buildCodOrderDocument,
  isPlainObject,
  validateCodOrderDocument,
} = require('./order-documents');
const {
  chooseMirrorSource,
  docRef,
  isValidCounterEvent,
  readUserCounters,
  snapshotData,
} = require('./order-finalization-service');
const { buildOrderNumber, UUID_V4_PATTERN } = require('./payment-intent-service');

const PAYMENT_INTENT_COLLECTION = 'payment_intents';
const ORDER_ANOMALY_COLLECTION = 'order_anomalies';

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

function normalizeCodBody(body) {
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
  if (body.draft.paymentMethod !== 'COD') {
    throw new CheckoutError('UNSUPPORTED_PAYMENT_METHOD', 'This endpoint only supports COD', {
      status: 400,
      field: 'draft.paymentMethod',
    });
  }
  return { orderId: body.orderId, draft: body.draft };
}

function isCollectedDocument(doc) {
  return (
    isPlainObject(doc) &&
    doc.paymentStatus === 'PAID' &&
    isPlainObject(doc.cod) &&
    doc.cod.status === 'COLLECTED'
  );
}

function codAnomalyObserved(intent, customer, admin) {
  return {
    paymentMethod: intent && intent.paymentMethod ? intent.paymentMethod : null,
    status: intent && intent.status ? intent.status : null,
    customerExists: Boolean(customer),
    adminExists: Boolean(admin),
    customerPaymentStatus:
      customer && customer.paymentStatus !== undefined ? customer.paymentStatus : null,
    adminPaymentStatus:
      admin && admin.paymentStatus !== undefined ? admin.paymentStatus : null,
    customerCodStatus:
      customer && isPlainObject(customer.cod) ? customer.cod.status : null,
    adminCodStatus: admin && isPlainObject(admin.cod) ? admin.cod.status : null,
  };
}

function createCodOrderService({
  firestore,
  pricingService,
  now = () => Date.now(),
} = {}) {
  if (
    !firestore ||
    typeof firestore.collection !== 'function' ||
    typeof firestore.runTransaction !== 'function'
  ) {
    throw new TypeError('A Firestore instance with collection() and runTransaction() is required');
  }
  if (!pricingService || typeof pricingService.priceDraft !== 'function') {
    throw new TypeError('A pricingService with priceDraft() is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  function writeAnomaly(transaction, { intent, code, customer, admin, nowIso }) {
    const anomalyRef = docRef(firestore, ORDER_ANOMALY_COLLECTION, intent.orderId);
    transaction.set(
      anomalyRef,
      {
        id: intent.orderId,
        orderId: intent.orderId,
        uid: intent.uid,
        code,
        status: 'OPEN',
        observed: codAnomalyObserved(intent, customer, admin),
        detectedAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    transaction.set(
      docRef(firestore, PAYMENT_INTENT_COLLECTION, intent.orderId),
      {
        status: 'RECONCILIATION',
        reconciliationReason: code,
        updatedAt: nowIso,
      },
      { merge: true }
    );
  }

  async function createCodOrder({ uid, body } = {}) {
    const normalizedUid = normalizeUid(uid);
    const { orderId, draft } = normalizeCodBody(body);
    const draftHash = computeDraftHash({ uid: normalizedUid, draft });

    let priced = null;
    if (pricingService && typeof pricingService.priceDraft === 'function') {
      // Only price when there is no existing intent; the transaction below
      // re-checks the existing intent to keep retries idempotent and unpriced.
      const existingIntentRef = docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId);
      const existingSnap = await existingIntentRef.get();
      if (!snapshotData(existingSnap)) {
        priced = await pricingService.priceDraft({ uid: normalizedUid, draft });
        if (priced.draft.paymentMethod !== 'COD') {
          throw new CheckoutError('UNSUPPORTED_PAYMENT_METHOD', 'This endpoint only supports COD', {
            status: 400,
            field: 'draft.paymentMethod',
          });
        }
      }
    }

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const intentRef = docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId);

    const outcome = await firestore.runTransaction(async (transaction) => {
      const intentSnap = await transaction.get(intentRef);
      const existingIntent = snapshotData(intentSnap);

      const customerRef = docRef(firestore, `users/${normalizedUid}/orders`, orderId);
      const adminRef = docRef(firestore, 'all_orders', orderId);
      const userRef = docRef(firestore, 'users', normalizedUid);
      const countEventRef = docRef(
        firestore,
        `users/${normalizedUid}/counter_events`,
        `count__${orderId}`
      );
      const spendEventRef = docRef(
        firestore,
        `users/${normalizedUid}/counter_events`,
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

      if (existingIntent) {
        if (
          existingIntent.uid !== normalizedUid ||
          existingIntent.draftHash !== draftHash ||
          existingIntent.paymentMethod !== 'COD'
        ) {
          return { type: 'conflict' };
        }
        if (existingIntent.status === 'RECONCILIATION') {
          return { type: 'reconciliation', code: existingIntent.reconciliationReason || 'PAYMENT_RECONCILIATION' };
        }
        if (
          existingIntent.status !== 'COD_PENDING' &&
          existingIntent.status !== 'COD_COLLECTED'
        ) {
          return { type: 'conflict' };
        }

        if (!customer && !admin) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'ORDER_DOCUMENTS_MISSING',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'ORDER_DOCUMENTS_MISSING' };
        }
        if (customer) {
          const validation = validateCodOrderDocument(customer, existingIntent);
          if (!validation.ok) {
            writeAnomaly(transaction, {
              intent: existingIntent,
              code: validation.code,
              customer,
              admin,
              nowIso,
            });
            return { type: 'anomaly', code: validation.code };
          }
        }
        if (admin) {
          const validation = validateCodOrderDocument(admin, existingIntent);
          if (!validation.ok) {
            writeAnomaly(transaction, {
              intent: existingIntent,
              code: validation.code,
              customer,
              admin,
              nowIso,
            });
            return { type: 'anomaly', code: validation.code };
          }
        }
        const customerCollected = customer ? isCollectedDocument(customer) : null;
        const adminCollected = admin ? isCollectedDocument(admin) : null;
        if (
          (customerCollected === true && adminCollected === false) ||
          (adminCollected === true && customerCollected === false)
        ) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'COD_STATE_CONFLICT',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'COD_STATE_CONFLICT' };
        }
        const expectedCollected = existingIntent.status === 'COD_COLLECTED';
        const observedCollected = customerCollected === true || adminCollected === true;
        if (expectedCollected !== observedCollected) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'COD_STATE_CONFLICT',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'COD_STATE_CONFLICT' };
        }

        const countExpected = {
          orderId,
          uid: normalizedUid,
          type: 'ORDER_COUNT',
        };
        const spendExpected = {
          orderId,
          uid: normalizedUid,
          type: 'TOTAL_SPENT',
          total: existingIntent.snapshot.total,
        };
        if (countEvent && !isValidCounterEvent(countEvent, countExpected)) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'COUNTER_EVENT_CONFLICT',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
        }
        if (spendEvent && !isValidCounterEvent(spendEvent, spendExpected)) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'COUNTER_EVENT_CONFLICT',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
        }
        if (!expectedCollected && spendEvent) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: 'COUNTER_EVENT_CONFLICT',
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
        }
        const counters = readUserCounters(userDoc);
        if (!counters.ok) {
          writeAnomaly(transaction, {
            intent: existingIntent,
            code: counters.code,
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: counters.code };
        }

        const needCount = !countEvent;
        const needSpend = expectedCollected && !spendEvent;
        if (needCount) {
          transaction.set(countEventRef, {
            id: `count__${orderId}`,
            orderId,
            uid: normalizedUid,
            type: 'ORDER_COUNT',
            delta: 1,
            paymentMethod: 'COD',
            source: 'COD_ORDER',
            appliedAt: nowIso,
          });
        }
        if (needSpend) {
          transaction.set(spendEventRef, {
            id: `spend__${orderId}`,
            orderId,
            uid: normalizedUid,
            type: 'TOTAL_SPENT',
            amount: existingIntent.snapshot.total,
            paymentMethod: 'COD',
            source: 'COD_COLLECTION',
            appliedAt: nowIso,
          });
        }
        if (needCount || needSpend) {
          transaction.set(
            userRef,
            {
              orderCount: counters.orderCount + (needCount ? 1 : 0),
              totalSpent: counters.totalSpent + (needSpend ? existingIntent.snapshot.total : 0),
            },
            { merge: true }
          );
        }

        const source = chooseMirrorSource(customer, admin);
        const existingCod = source && isPlainObject(source.cod) ? source.cod : {};
        const collectedAt =
          existingIntent.codCollectedAt ||
          (typeof existingCod.collectedAt === 'string' ? existingCod.collectedAt : null) ||
          nowIso;
        const collectedBy =
          existingIntent.codCollectedBy ||
          (typeof existingCod.collectedBy === 'string' ? existingCod.collectedBy : null) ||
          null;
        const finalOrder = buildCodOrderDocument({
          intent: existingIntent,
          existingCustomer: source,
          existingAdmin: null,
          nowIso: expectedCollected ? collectedAt : nowIso,
          collected: expectedCollected,
          collectedBy,
          collectedAt,
        });
        transaction.set(customerRef, finalOrder);
        transaction.set(adminRef, finalOrder);
        return {
          type: expectedCollected ? 'collected' : 'pending',
          orderId,
          order: finalOrder,
        };
      }

      if (customer || admin || countEvent || spendEvent) {
        const anomalyRef = docRef(firestore, ORDER_ANOMALY_COLLECTION, orderId);
        transaction.set(
          anomalyRef,
          {
            id: orderId,
            orderId,
            uid: normalizedUid,
            code: 'COD_ORDER_ID_CONFLICT',
            status: 'OPEN',
            observed: {
              customerExists: Boolean(customer),
              adminExists: Boolean(admin),
              countEventExists: Boolean(countEvent),
              spendEventExists: Boolean(spendEvent),
            },
            detectedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        return { type: 'conflict' };
      }

      const counters = readUserCounters(userDoc);
      if (!counters.ok) {
        const anomalyRef = docRef(firestore, ORDER_ANOMALY_COLLECTION, orderId);
        transaction.set(
          anomalyRef,
          {
            id: orderId,
            orderId,
            uid: normalizedUid,
            code: counters.code,
            status: 'OPEN',
            observed: { uid: normalizedUid },
            detectedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        return { type: 'anomaly', code: counters.code };
      }

      if (!priced) {
        throw new CheckoutError('INTENT_STATE_INVALID', 'Checkout pricing is unavailable', {
          status: 409,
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
        orderNumber: buildOrderNumber(orderId),
        paymentMethod: 'COD',
        snapshot,
        status: 'COD_PENDING',
        createdAt: nowIso,
        createdAtEpochSeconds: Math.floor(nowMs / 1000),
        updatedAt: nowIso,
      };
      const finalOrder = buildCodOrderDocument({
        intent: candidate,
        existingCustomer: null,
        existingAdmin: null,
        nowIso,
        collected: false,
      });
      transaction.set(intentRef, candidate);
      transaction.set(customerRef, finalOrder);
      transaction.set(adminRef, finalOrder);
      transaction.set(countEventRef, {
        id: `count__${orderId}`,
        orderId,
        uid: normalizedUid,
        type: 'ORDER_COUNT',
        delta: 1,
        paymentMethod: 'COD',
        source: 'COD_ORDER',
        appliedAt: nowIso,
      });
      transaction.set(
        userRef,
        { orderCount: counters.orderCount + 1 },
        { merge: true }
      );
      return { type: 'pending', orderId, order: finalOrder };
    });

    if (outcome.type === 'conflict') {
      throw new CheckoutError('ORDER_ID_CONFLICT', 'Order ID is already used for a different order', {
        status: 409,
      });
    }
    if (outcome.type === 'reconciliation') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Order requires reconciliation', {
        status: 409,
      });
    }
    if (outcome.type === 'anomaly') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Order requires reconciliation', {
        status: 409,
      });
    }
    return {
      type: 'cod_order',
      data: {
        state: outcome.type === 'collected' ? 'COD_COLLECTED' : 'COD_PENDING',
        orderId,
        orderNumber: outcome.order.orderNumber,
        paymentMethod: 'COD',
        paymentStatus: outcome.order.paymentStatus,
        orderStatus: outcome.order.status,
        subtotal: outcome.order.subtotal,
        deliveryCharge: outcome.order.deliveryCharge,
        discount: outcome.order.discount,
        total: outcome.order.total,
        currency: outcome.order.currency,
        order: outcome.order,
      },
    };
  }

  async function collectCodPayment({ adminUid, orderId } = {}) {
    if (typeof adminUid !== 'string' || adminUid.trim() === '') {
      throw new CheckoutError('UNAUTHENTICATED', 'Admin authentication is required', {
        status: 401,
      });
    }
    if (typeof orderId !== 'string' || !UUID_V4_PATTERN.test(orderId)) {
      throw new CheckoutError('INVALID_ORDER_ID', 'orderId must be a valid UUID v4', {
        status: 400,
        field: 'orderId',
      });
    }
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const intentRef = docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId);

    const outcome = await firestore.runTransaction(async (transaction) => {
      const intentSnap = await transaction.get(intentRef);
      const intent = snapshotData(intentSnap);
      if (!intent) return { type: 'not_found' };
      if (intent.paymentMethod !== 'COD') return { type: 'not_cod' };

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

      if (intent.status === 'RECONCILIATION') {
        return { type: 'reconciliation', code: intent.reconciliationReason || 'PAYMENT_RECONCILIATION' };
      }
      if (intent.status !== 'COD_PENDING' && intent.status !== 'COD_COLLECTED') {
        return { type: 'not_cod' };
      }
      if (!customer && !admin) {
        writeAnomaly(transaction, {
          intent,
          code: 'ORDER_DOCUMENTS_MISSING',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'ORDER_DOCUMENTS_MISSING' };
      }
      if (customer) {
        const validation = validateCodOrderDocument(customer, intent);
        if (!validation.ok) {
          writeAnomaly(transaction, {
            intent,
            code: validation.code,
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: validation.code };
        }
      }
      if (admin) {
        const validation = validateCodOrderDocument(admin, intent);
        if (!validation.ok) {
          writeAnomaly(transaction, {
            intent,
            code: validation.code,
            customer,
            admin,
            nowIso,
          });
          return { type: 'anomaly', code: validation.code };
        }
      }
      const customerCollected = customer ? isCollectedDocument(customer) : null;
      const adminCollected = admin ? isCollectedDocument(admin) : null;
      if (
        (customerCollected === true && adminCollected === false) ||
        (adminCollected === true && customerCollected === false)
      ) {
        writeAnomaly(transaction, {
          intent,
          code: 'COD_STATE_CONFLICT',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'COD_STATE_CONFLICT' };
      }
      const expectedCollected = intent.status === 'COD_COLLECTED';
      const observedCollected = customerCollected === true || adminCollected === true;
      if (expectedCollected !== observedCollected) {
        writeAnomaly(transaction, {
          intent,
          code: 'COD_STATE_CONFLICT',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'COD_STATE_CONFLICT' };
      }
      const alreadyCollected = expectedCollected;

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
        writeAnomaly(transaction, {
          intent,
          code: 'COUNTER_EVENT_CONFLICT',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
      }
      if (spendEvent && !isValidCounterEvent(spendEvent, spendExpected)) {
        writeAnomaly(transaction, {
          intent,
          code: 'COUNTER_EVENT_CONFLICT',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
      }
      if (!alreadyCollected && spendEvent) {
        writeAnomaly(transaction, {
          intent,
          code: 'COUNTER_EVENT_CONFLICT',
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: 'COUNTER_EVENT_CONFLICT' };
      }
      const counters = readUserCounters(userDoc);
      if (!counters.ok) {
        writeAnomaly(transaction, {
          intent,
          code: counters.code,
          customer,
          admin,
          nowIso,
        });
        return { type: 'anomaly', code: counters.code };
      }

      const source = chooseMirrorSource(customer, admin);
      const existingCod = source && isPlainObject(source.cod) ? source.cod : {};
      const collectedAt = alreadyCollected
        ? intent.codCollectedAt ||
          (typeof existingCod.collectedAt === 'string' ? existingCod.collectedAt : null) ||
          nowIso
        : nowIso;
      const collectedBy = alreadyCollected
        ? intent.codCollectedBy ||
          (typeof existingCod.collectedBy === 'string' ? existingCod.collectedBy : null) ||
          adminUid
        : adminUid;

      const needCount = !countEvent;
      const needSpend = !spendEvent;
      if (needCount) {
        transaction.set(countEventRef, {
          id: `count__${orderId}`,
          orderId,
          uid: intent.uid,
          type: 'ORDER_COUNT',
          delta: 1,
          paymentMethod: 'COD',
          source: 'COD_ORDER',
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
          paymentMethod: 'COD',
          source: 'COD_COLLECTION',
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

      const finalOrder = buildCodOrderDocument({
        intent,
        existingCustomer: source,
        existingAdmin: null,
        nowIso: alreadyCollected ? collectedAt : nowIso,
        collected: true,
        collectedBy,
        collectedAt,
      });
      transaction.set(customerRef, finalOrder);
      transaction.set(adminRef, finalOrder);
      if (!alreadyCollected) {
        transaction.set(
          intentRef,
          {
            status: 'COD_COLLECTED',
            codCollectedAt: nowIso,
            codCollectedBy: adminUid,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      } else if (intent.status !== 'COD_COLLECTED') {
        transaction.set(
          intentRef,
          {
            status: 'COD_COLLECTED',
            codCollectedAt: collectedAt,
            codCollectedBy: collectedBy,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }
      return {
        type: alreadyCollected ? 'idempotent' : 'collected',
        orderId,
        order: finalOrder,
      };
    });

    if (outcome.type === 'not_found') {
      throw new CheckoutError('ORDER_NOT_FOUND', 'Order was not found', { status: 404 });
    }
    if (outcome.type === 'not_cod') {
      throw new CheckoutError('NOT_COD_ORDER', 'Order is not a Cash on Delivery order', {
        status: 409,
      });
    }
    if (outcome.type === 'reconciliation') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Order requires reconciliation', {
        status: 409,
      });
    }
    if (outcome.type === 'anomaly') {
      throw new CheckoutError('PAYMENT_RECONCILIATION', 'Order requires reconciliation', {
        status: 409,
      });
    }
    return {
      type: 'cod_collected',
      data: {
        state: 'COD_COLLECTED',
        orderId,
        orderNumber: outcome.order.orderNumber,
        paymentMethod: 'COD',
        paymentStatus: outcome.order.paymentStatus,
        orderStatus: outcome.order.status,
        total: outcome.order.total,
        currency: outcome.order.currency,
        order: outcome.order,
      },
    };
  }

  return Object.freeze({ createCodOrder, collectCodPayment });
}

module.exports = {
  createCodOrderService,
  isCollectedDocument,
  normalizeCodBody,
};
