'use strict';

const ORDER_STATUSES = Object.freeze([
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'RETURNED',
]);

const PAID_ORDER_STATUSES = new Set(['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED']);
const ADDRESS_COMPARE_FIELDS = Object.freeze([
  'name',
  'phone',
  'street',
  'city',
  'state',
  'pincode',
]);

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function orderItemsFromSnapshot(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => ({
    productId: item.productId,
    skuId: item.skuId,
    productName: item.productName,
    productImage: item.productImage,
    weight: item.weight,
    price: item.unitPrice,
    quantity: item.quantity,
  }));
}

function addressIsValid(value) {
  return isPlainObject(value) && ADDRESS_COMPARE_FIELDS.every((field) => typeof value[field] === 'string');
}

function immutableValidation(doc, intent) {
  if (!isPlainObject(doc)) return { ok: false, code: 'ORDER_DOCUMENT_INVALID' };
  if (!intent || !intent.snapshot || !isPlainObject(intent.snapshot)) {
    return { ok: false, code: 'INTENT_SNAPSHOT_INVALID' };
  }
  const snapshot = intent.snapshot;
  if (doc.id !== undefined && doc.id !== intent.orderId) {
    return { ok: false, code: 'ORDER_ID_CONFLICT' };
  }
  if (doc.userId !== intent.uid) {
    return { ok: false, code: 'ORDER_OWNER_CONFLICT' };
  }
  if (doc.orderNumber !== intent.orderNumber) {
    return { ok: false, code: 'ORDER_NUMBER_CONFLICT' };
  }
  if (doc.paymentMethod !== intent.paymentMethod) {
    return { ok: false, code: 'PAYMENT_METHOD_CONFLICT' };
  }
  if (!Array.isArray(doc.items)) {
    return { ok: false, code: 'ORDER_ITEMS_CONFLICT' };
  }
  const expectedItems = orderItemsFromSnapshot(snapshot.items);
  if (doc.items.length !== expectedItems.length) {
    return { ok: false, code: 'ORDER_ITEMS_CONFLICT' };
  }
  for (let index = 0; index < expectedItems.length; index += 1) {
    const existing = doc.items[index];
    const expected = expectedItems[index];
    if (
      !isPlainObject(existing) ||
      existing.productId !== expected.productId ||
      existing.skuId !== expected.skuId ||
      existing.productName !== expected.productName ||
      existing.productImage !== expected.productImage ||
      existing.weight !== expected.weight ||
      existing.price !== expected.price ||
      existing.quantity !== expected.quantity
    ) {
      return { ok: false, code: 'ORDER_ITEMS_CONFLICT' };
    }
  }
  if (!addressIsValid(doc.shippingAddress) || !addressIsValid(snapshot.shippingAddress)) {
    return { ok: false, code: 'ORDER_ADDRESS_CONFLICT' };
  }
  for (const field of ADDRESS_COMPARE_FIELDS) {
    if (doc.shippingAddress[field] !== snapshot.shippingAddress[field]) {
      return { ok: false, code: 'ORDER_ADDRESS_CONFLICT' };
    }
  }
  if ((doc.notes === undefined || doc.notes === null ? '' : doc.notes) !== (snapshot.notes || '')) {
    return { ok: false, code: 'ORDER_NOTES_CONFLICT' };
  }
  for (const field of ['subtotal', 'deliveryCharge', 'discount', 'total']) {
    if (!Number.isSafeInteger(doc[field]) || doc[field] !== snapshot[field]) {
      return { ok: false, code: 'ORDER_TOTAL_CONFLICT' };
    }
  }
  if (doc.currency !== undefined && doc.currency !== snapshot.currency) {
    return { ok: false, code: 'ORDER_CURRENCY_CONFLICT' };
  }
  return { ok: true };
}

function validateOnlineOrderDocument(doc, intent, { paymentId, razorpayOrderId }) {
  const immutable = immutableValidation(doc, intent);
  if (!immutable.ok) return immutable;
  if (doc.paymentMethod !== 'RAZORPAY') {
    return { ok: false, code: 'PAYMENT_METHOD_CONFLICT' };
  }
  if (
    doc.paymentId !== undefined &&
    doc.paymentId !== null &&
    doc.paymentId !== '' &&
    doc.paymentId !== paymentId
  ) {
    return { ok: false, code: 'PAYMENT_ID_CONFLICT' };
  }
  if (
    doc.razorpayOrderId !== undefined &&
    doc.razorpayOrderId !== null &&
    doc.razorpayOrderId !== '' &&
    doc.razorpayOrderId !== razorpayOrderId
  ) {
    return { ok: false, code: 'RAZORPAY_ORDER_ID_CONFLICT' };
  }
  if (doc.paymentStatus === 'PAID') {
    if (doc.paymentId !== paymentId) {
      return { ok: false, code: 'PAYMENT_ID_CONFLICT' };
    }
    if (doc.razorpayOrderId !== undefined && doc.razorpayOrderId !== razorpayOrderId) {
      return { ok: false, code: 'RAZORPAY_ORDER_ID_CONFLICT' };
    }
    return { ok: true };
  }
  if (
    doc.paymentStatus === undefined ||
    doc.paymentStatus === null ||
    doc.paymentStatus === 'PENDING'
  ) {
    return { ok: true };
  }
  return { ok: false, code: 'PAYMENT_STATUS_CONFLICT' };
}

function validateCodOrderDocument(doc, intent) {
  const immutable = immutableValidation(doc, intent);
  if (!immutable.ok) return immutable;
  if (doc.paymentMethod !== 'COD') {
    return { ok: false, code: 'PAYMENT_METHOD_CONFLICT' };
  }
  if (
    (doc.paymentId !== undefined && doc.paymentId !== null && doc.paymentId !== '') ||
    (doc.razorpayOrderId !== undefined &&
      doc.razorpayOrderId !== null &&
      doc.razorpayOrderId !== '')
  ) {
    return { ok: false, code: 'COD_PAYMENT_ID_CONFLICT' };
  }
  const cod = doc.cod;
  const codStatus = isPlainObject(cod) ? cod.status : undefined;
  if (doc.paymentStatus === 'PAID') {
    if (codStatus !== 'COLLECTED') {
      return { ok: false, code: 'COD_STATE_CONFLICT' };
    }
    return { ok: true };
  }
  if (doc.paymentStatus === 'PENDING' || doc.paymentStatus === undefined) {
    if (codStatus !== undefined && codStatus !== 'PENDING') {
      return { ok: false, code: 'COD_STATE_CONFLICT' };
    }
    return { ok: true };
  }
  return { ok: false, code: 'COD_STATE_CONFLICT' };
}

function timelineEntry(status, timestamp, description) {
  return { status, timestamp, description };
}

function validTimeline(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry) =>
        isPlainObject(entry) &&
        ORDER_STATUSES.includes(entry.status) &&
        typeof entry.timestamp === 'string' &&
        typeof entry.description === 'string'
    )
    .map((entry) => ({
      status: entry.status,
      timestamp: entry.timestamp,
      description: entry.description,
    }));
}

function buildOnlineTimeline(source, status, nowIso) {
  const timeline = validTimeline(source && source.timeline);
  const alreadyConfirmed = timeline.some(
    (entry) =>
      entry.status === 'CONFIRMED' &&
      entry.description === 'Payment verified successfully'
  );
  if (!alreadyConfirmed) {
    timeline.push(timelineEntry(status, nowIso, 'Payment verified successfully'));
  }
  return timeline;
}

function chooseOnlineStatus(source) {
  if (source && PAID_ORDER_STATUSES.has(source.status)) return source.status;
  return 'CONFIRMED';
}

function buildOnlineOrderDocument({
  intent,
  paymentId,
  razorpayOrderId,
  existingCustomer,
  existingAdmin,
  finalizedAt,
}) {
  const source = existingCustomer || existingAdmin || null;
  const status = chooseOnlineStatus(source);
  const createdAt =
    source && typeof source.createdAt === 'string' && source.createdAt !== ''
      ? source.createdAt
      : intent.createdAt;
  return {
    id: intent.orderId,
    userId: intent.uid,
    orderNumber: intent.orderNumber,
    items: orderItemsFromSnapshot(intent.snapshot.items),
    status,
    timeline: buildOnlineTimeline(source, status, finalizedAt),
    shippingAddress: { ...intent.snapshot.shippingAddress },
    paymentMethod: 'RAZORPAY',
    paymentStatus: 'PAID',
    paymentId,
    razorpayOrderId,
    subtotal: intent.snapshot.subtotal,
    deliveryCharge: intent.snapshot.deliveryCharge,
    discount: intent.snapshot.discount,
    total: intent.snapshot.total,
    currency: intent.snapshot.currency || 'INR',
    couponApplied: source && source.couponApplied !== undefined ? source.couponApplied : null,
    notes: intent.snapshot.notes || '',
    createdAt,
    updatedAt: finalizedAt,
    estimatedDelivery:
      source && source.estimatedDelivery !== undefined ? source.estimatedDelivery : null,
    paymentVerifiedAt: finalizedAt,
  };
}

function chooseCodStatus(source) {
  if (source && ORDER_STATUSES.includes(source.status)) return source.status;
  return 'PENDING';
}

function buildCodOrderDocument({
  intent,
  existingCustomer,
  existingAdmin,
  nowIso,
  collected = false,
  collectedBy,
  collectedAt,
}) {
  const source = existingCustomer || existingAdmin || null;
  const status = chooseCodStatus(source);
  const createdAt =
    source && typeof source.createdAt === 'string' && source.createdAt !== ''
      ? source.createdAt
      : intent.createdAt || nowIso;
  const timeline = validTimeline(source && source.timeline);
  if (collected) {
    if (!timeline.some((entry) => entry.description === 'Cash on Delivery payment collected')) {
      timeline.push(timelineEntry(status, collectedAt || nowIso, 'Cash on Delivery payment collected'));
    }
  } else if (timeline.length === 0) {
    timeline.push(timelineEntry('PENDING', createdAt, 'Order placed successfully (Cash on Delivery)'));
  }

  const doc = {
    id: intent.orderId,
    userId: intent.uid,
    orderNumber: intent.orderNumber,
    items: orderItemsFromSnapshot(intent.snapshot.items),
    status,
    timeline,
    shippingAddress: { ...intent.snapshot.shippingAddress },
    paymentMethod: 'COD',
    paymentStatus: collected ? 'PAID' : 'PENDING',
    cod: collected
      ? {
          status: 'COLLECTED',
          collectedAt: collectedAt || nowIso,
          collectedBy: collectedBy || null,
        }
      : { status: 'PENDING' },
    subtotal: intent.snapshot.subtotal,
    deliveryCharge: intent.snapshot.deliveryCharge,
    discount: intent.snapshot.discount,
    total: intent.snapshot.total,
    currency: intent.snapshot.currency || 'INR',
    couponApplied: source && source.couponApplied !== undefined ? source.couponApplied : null,
    notes: intent.snapshot.notes || '',
    createdAt,
    updatedAt: nowIso,
    estimatedDelivery:
      source && source.estimatedDelivery !== undefined ? source.estimatedDelivery : null,
  };
  if (collected) doc.paymentCollectedAt = collectedAt || nowIso;
  return doc;
}

function buildAdminUpdatedOrder(existing, userId, status, timestamp) {
  const timeline = validTimeline(existing.timeline);
  timeline.push(timelineEntry(status, timestamp, `Order marked ${status.toLowerCase()}`));
  return {
    ...existing,
    id: existing.id || '',
    userId: existing.userId || userId,
    status,
    timeline,
    updatedAt: timestamp,
  };
}

module.exports = {
  ORDER_STATUSES,
  PAID_ORDER_STATUSES,
  buildAdminUpdatedOrder,
  buildCodOrderDocument,
  buildOnlineOrderDocument,
  immutableValidation,
  isPlainObject,
  orderItemsFromSnapshot,
  timelineEntry,
  validateCodOrderDocument,
  validateOnlineOrderDocument,
};
