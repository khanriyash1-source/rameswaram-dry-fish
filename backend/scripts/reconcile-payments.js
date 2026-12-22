#!/usr/bin/env node
'use strict';

const { getFirebaseAdmin } = require('../src/firebase-admin');

const ORDER_ANOMALY_COLLECTION = 'order_anomalies';
const PAYMENT_INTENT_COLLECTION = 'payment_intents';
const WEBHOOK_EVENT_COLLECTION = 'webhook_events';

function collectionName(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError('collection name is required');
  }
  return value;
}

async function readMatchingDocuments(firestore, name, field, value) {
  collectionName(name);
  if (!firestore || typeof firestore.collection !== 'function') {
    throw new TypeError('A Firestore instance with collection() is required');
  }
  let ref = firestore.collection(name);
  if (ref && typeof ref.where === 'function') {
    ref = ref.where(field, '==', value);
  }
  if (!ref || typeof ref.get !== 'function') {
    throw new TypeError(`Collection ${name} does not support get()`);
  }
  const snapshot = await ref.get();
  const docs = snapshot && Array.isArray(snapshot.docs) ? snapshot.docs : [];
  return docs
    .map((doc) => {
      const data = doc && typeof doc.data === 'function' ? doc.data() : null;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      return { id: doc.id, ...data };
    })
    .filter((item) => item && item[field] === value);
}

function sortByDateDesc(items, field) {
  return [...items].sort((a, b) => {
    const left = typeof a[field] === 'string' ? a[field] : '';
    const right = typeof b[field] === 'string' ? b[field] : '';
    return right.localeCompare(left);
  });
}

function projectOpenAnomaly(item) {
  return {
    orderId: item.orderId || item.id || null,
    uid: item.uid || null,
    code: item.code || null,
    status: item.status || null,
    detectedAt: item.detectedAt || null,
    updatedAt: item.updatedAt || null,
    observed: item.observed || null,
  };
}

function projectAnomalyWebhook(item) {
  return {
    eventId: item.eventId || item.id || null,
    eventType: item.eventType || null,
    anomalyCode: item.anomalyCode || null,
    orderId: item.orderId || null,
    uid: item.uid || null,
    razorpayOrderId: item.razorpayOrderId || null,
    receivedAt: item.receivedAt || null,
    processedAt: item.processedAt || null,
  };
}

function projectReconciliationIntent(item) {
  return {
    orderId: item.orderId || item.id || null,
    uid: item.uid || null,
    paymentMethod: item.paymentMethod || null,
    status: item.status || null,
    reconciliationReason: item.reconciliationReason || null,
    razorpayOrderId: item.razorpayOrderId || null,
    finalizedPaymentId: item.finalizedPaymentId || null,
    updatedAt: item.updatedAt || null,
  };
}

async function collectReconciliationReport({ firestore, now = () => new Date() } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const [openAnomalyDocs, anomalyWebhookDocs, reconciliationIntentDocs] = await Promise.all([
    readMatchingDocuments(firestore, ORDER_ANOMALY_COLLECTION, 'status', 'OPEN'),
    readMatchingDocuments(firestore, WEBHOOK_EVENT_COLLECTION, 'status', 'ANOMALY'),
    readMatchingDocuments(firestore, PAYMENT_INTENT_COLLECTION, 'status', 'RECONCILIATION'),
  ]);

  const openAnomalies = sortByDateDesc(openAnomalyDocs.map(projectOpenAnomaly), 'updatedAt');
  const anomalyWebhooks = sortByDateDesc(
    anomalyWebhookDocs.map(projectAnomalyWebhook),
    'processedAt'
  );
  const reconciliationIntents = sortByDateDesc(
    reconciliationIntentDocs.map(projectReconciliationIntent),
    'updatedAt'
  );

  const generatedAt = now();
  return {
    readOnly: true,
    generatedAt:
      generatedAt instanceof Date ? generatedAt.toISOString() : new Date(generatedAt).toISOString(),
    counts: {
      openAnomalies: openAnomalies.length,
      anomalyWebhooks: anomalyWebhooks.length,
      reconciliationIntents: reconciliationIntents.length,
    },
    openAnomalies,
    anomalyWebhooks,
    reconciliationIntents,
  };
}

function printUsage() {
  process.stdout.write(
    'Usage: node scripts/reconcile-payments.js\n' +
      'Read-only report of open order anomalies, anomaly webhooks, and reconciliation intents.\n' +
      'Requires FIREBASE_SERVICE_ACCOUNT_JSON for the configured Firebase project.\n'
  );
}

async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    return;
  }
  if (argv.length > 0) {
    throw new Error(`Unknown arguments: ${argv.join(' ')}`);
  }
  const { firestore } = getFirebaseAdmin();
  const report = await collectReconciliationReport({ firestore });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Reconciliation report failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  collectReconciliationReport,
  readMatchingDocuments,
};
