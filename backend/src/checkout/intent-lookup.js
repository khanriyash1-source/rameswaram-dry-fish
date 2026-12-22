'use strict';

const { PAYMENT_INTENT_COLLECTION } = require('./payment-intent-repository');
const {
  RAZORPAY_INDEX_COLLECTION,
  docRef,
  snapshotData,
} = require('./order-finalization-service');

function readIntentDocument(snapshot) {
  const data = snapshotData(snapshot);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

async function getIntentById(firestore, orderId) {
  if (typeof orderId !== 'string' || orderId.trim() === '') return null;
  const snapshot = await docRef(firestore, PAYMENT_INTENT_COLLECTION, orderId).get();
  return readIntentDocument(snapshot);
}

async function findIntentByRazorpayOrderId({
  firestore,
  razorpayOrderId,
  orderIdHint,
} = {}) {
  if (!firestore || typeof firestore.collection !== 'function') {
    throw new TypeError('A Firestore instance is required');
  }
  if (typeof razorpayOrderId !== 'string' || razorpayOrderId.trim() === '') return null;

  try {
    const indexSnap = await docRef(
      firestore,
      RAZORPAY_INDEX_COLLECTION,
      razorpayOrderId
    ).get();
    const index = snapshotData(indexSnap);
    if (index && typeof index.orderId === 'string') {
      const intent = await getIntentById(firestore, index.orderId);
      if (intent && intent.razorpayOrderId === razorpayOrderId) return intent;
    }
  } catch {
    // Fall through to the deterministic hint/query lookup.
  }

  if (typeof orderIdHint === 'string' && orderIdHint.trim() !== '') {
    const intent = await getIntentById(firestore, orderIdHint);
    if (intent && intent.razorpayOrderId === razorpayOrderId) return intent;
  }

  try {
    const collection = firestore.collection(PAYMENT_INTENT_COLLECTION);
    if (typeof collection.where !== 'function') return null;
    let query = collection.where('razorpayOrderId', '==', razorpayOrderId);
    if (query && typeof query.limit === 'function') query = query.limit(2);
    if (!query || typeof query.get !== 'function') return null;
    const snapshot = await query.get();
    const docs = snapshot && Array.isArray(snapshot.docs) ? snapshot.docs : [];
    for (const doc of docs) {
      const data = doc && typeof doc.data === 'function' ? doc.data() : null;
      if (data && data.razorpayOrderId === razorpayOrderId) {
        return data;
      }
    }
  } catch {
    return null;
  }
  return null;
}

module.exports = {
  findIntentByRazorpayOrderId,
  getIntentById,
};
