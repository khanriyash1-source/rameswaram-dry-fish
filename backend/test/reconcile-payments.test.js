'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  collectReconciliationReport,
  readMatchingDocuments,
} = require('../scripts/reconcile-payments');

function createMockFirestore(dataByCollection) {
  const calls = [];
  const firestore = {
    calls,
    collection(name) {
      const query = {
        where(field, operator, value) {
          calls.push({ type: 'where', name, field, operator, value });
          return query;
        },
        async get() {
          calls.push({ type: 'get', name });
          const docs = (dataByCollection[name] || []).map(({ id, ...data }) => ({
            id,
            data: () => data,
          }));
          return { docs };
        },
      };
      calls.push({ type: 'collection', name });
      return query;
    },
  };
  return firestore;
}

test('reconciliation report is read-only and filters open anomalies, anomaly webhooks, and reconciliation intents', async () => {
  const firestore = createMockFirestore({
    order_anomalies: [
      {
        id: 'order-1',
        orderId: 'order-1',
        uid: 'uid-1',
        code: 'PAYMENT_AMOUNT_MISMATCH',
        status: 'OPEN',
        updatedAt: '2026-12-20T10:00:00.000Z',
        observed: { status: 'RECONCILIATION' },
      },
      {
        id: 'order-2',
        orderId: 'order-2',
        uid: 'uid-2',
        code: 'PAYMENT_AMOUNT_MISMATCH',
        status: 'RESOLVED',
        updatedAt: '2026-12-20T11:00:00.000Z',
      },
    ],
    webhook_events: [
      {
        id: 'evt-1',
        eventId: 'evt-1',
        eventType: 'payment.captured',
        status: 'ANOMALY',
        anomalyCode: 'INTENT_NOT_FOUND',
        razorpayOrderId: 'order_rzp_1',
        processedAt: '2026-12-20T12:00:00.000Z',
      },
      {
        id: 'evt-2',
        eventId: 'evt-2',
        eventType: 'payment.captured',
        status: 'PROCESSED',
        processedAt: '2026-12-20T13:00:00.000Z',
      },
    ],
    payment_intents: [
      {
        id: 'order-3',
        orderId: 'order-3',
        uid: 'uid-3',
        paymentMethod: 'RAZORPAY',
        status: 'RECONCILIATION',
        reconciliationReason: 'RAZORPAY_AMOUNT_MISMATCH',
        razorpayOrderId: 'order_rzp_3',
        updatedAt: '2026-12-20T14:00:00.000Z',
      },
      {
        id: 'order-4',
        orderId: 'order-4',
        uid: 'uid-4',
        paymentMethod: 'RAZORPAY',
        status: 'FINALIZED',
        updatedAt: '2026-12-20T15:00:00.000Z',
      },
    ],
  });

  const report = await collectReconciliationReport({
    firestore,
    now: () => new Date('2026-12-20T16:00:00.000Z'),
  });

  assert.equal(report.readOnly, true);
  assert.equal(report.generatedAt, '2026-12-20T16:00:00.000Z');
  assert.deepEqual(report.counts, {
    openAnomalies: 1,
    anomalyWebhooks: 1,
    reconciliationIntents: 1,
  });
  assert.equal(report.openAnomalies[0].orderId, 'order-1');
  assert.equal(report.anomalyWebhooks[0].eventId, 'evt-1');
  assert.equal(report.reconciliationIntents[0].orderId, 'order-3');
  assert.deepEqual(
    firestore.calls.filter((call) => call.type === 'where'),
    [
      { type: 'where', name: 'order_anomalies', field: 'status', operator: '==', value: 'OPEN' },
      { type: 'where', name: 'webhook_events', field: 'status', operator: '==', value: 'ANOMALY' },
      {
        type: 'where',
        name: 'payment_intents',
        field: 'status',
        operator: '==',
        value: 'RECONCILIATION',
      },
    ]
  );
  assert.equal(firestore.runTransaction, undefined);
  assert.equal(firestore.batch, undefined);
});

test('reconciliation report sorts newest first and tolerates missing fields', async () => {
  const firestore = createMockFirestore({
    order_anomalies: [
      { id: 'older', orderId: 'older', status: 'OPEN', updatedAt: '2026-12-19T10:00:00.000Z' },
      { id: 'newer', orderId: 'newer', status: 'OPEN', updatedAt: '2026-12-20T10:00:00.000Z' },
      { id: 'undated', status: 'OPEN' },
    ],
  });

  const report = await collectReconciliationReport({
    firestore,
    now: () => new Date('2026-12-20T16:00:00.000Z'),
  });

  assert.deepEqual(
    report.openAnomalies.map((item) => item.orderId),
    ['newer', 'older', 'undated']
  );
  assert.equal(report.openAnomalies[2].uid, null);
  assert.equal(report.openAnomalies[2].updatedAt, null);
});

test('reconciliation report rejects invalid dependencies before reading Firestore', async () => {
  await assert.rejects(
    () => collectReconciliationReport({ firestore: null }),
    /Firestore instance/
  );
  await assert.rejects(
    () => collectReconciliationReport({ firestore: createMockFirestore({}), now: 'bad' }),
    /now must be a function/
  );
  await assert.rejects(
    () => readMatchingDocuments(createMockFirestore({}), '', 'status', 'OPEN'),
    /collection name is required/
  );
});
