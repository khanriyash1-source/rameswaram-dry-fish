'use strict';

const { CheckoutError } = require('./errors');
const {
  ORDER_STATUSES,
  buildAdminUpdatedOrder,
  isPlainObject,
} = require('./order-documents');
const { docRef, snapshotData } = require('./order-finalization-service');
const { UUID_V4_PATTERN } = require('./payment-intent-service');

function createAdminOrderService({ firestore, now = () => Date.now() } = {}) {
  if (
    !firestore ||
    typeof firestore.collection !== 'function' ||
    typeof firestore.runTransaction !== 'function'
  ) {
    throw new TypeError('A Firestore instance with collection() and runTransaction() is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  async function updateOrderStatus({ adminUid, orderId, status } = {}) {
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
    if (typeof status !== 'string' || !ORDER_STATUSES.includes(status)) {
      throw new CheckoutError('INVALID_ORDER_STATUS', 'status is not a valid order status', {
        status: 400,
        field: 'status',
      });
    }

    const nowIso = new Date(now()).toISOString();
    const adminRef = docRef(firestore, 'all_orders', orderId);

    const outcome = await firestore.runTransaction(async (transaction) => {
      const adminSnap = await transaction.get(adminRef);
      const admin = snapshotData(adminSnap);
      if (!admin || !isPlainObject(admin)) return { type: 'not_found' };
      const userId = admin.userId;
      if (typeof userId !== 'string' || userId.trim() === '') {
        return { type: 'invalid_order' };
      }
      const customerRef = docRef(firestore, `users/${userId}/orders`, orderId);
      const customerSnap = await transaction.get(customerRef);
      const customer = snapshotData(customerSnap);

      const canonicalAdmin =
        admin.status === status
          ? { ...admin, id: admin.id || orderId, userId }
          : {
              ...buildAdminUpdatedOrder(admin, userId, status, nowIso),
              id: orderId,
              userId,
            };

      let customerNeedsWrite = false;
      if (!customer || !isPlainObject(customer)) {
        customerNeedsWrite = true;
      } else if (
        customer.status !== status ||
        customer.userId !== userId ||
        customer.id !== orderId
      ) {
        customerNeedsWrite = true;
      }

      if (admin.status === status && !customerNeedsWrite) {
        return { type: 'idempotent', order: canonicalAdmin };
      }

      const canonicalCustomer = {
        ...canonicalAdmin,
        id: orderId,
        userId,
      };
      transaction.set(adminRef, canonicalAdmin);
      transaction.set(customerRef, canonicalCustomer);
      return {
        type: admin.status === status ? 'idempotent' : 'updated',
        order: canonicalAdmin,
      };
    });

    if (outcome.type === 'not_found') {
      throw new CheckoutError('ORDER_NOT_FOUND', 'Order was not found', { status: 404 });
    }
    if (outcome.type === 'invalid_order') {
      throw new CheckoutError('ORDER_DATA_INVALID', 'Order is missing an owner', { status: 409 });
    }
    return {
      type: 'order_status',
      data: {
        orderId,
        status: outcome.order.status,
        paymentMethod: outcome.order.paymentMethod,
        paymentStatus: outcome.order.paymentStatus,
        order: outcome.order,
      },
    };
  }

  return Object.freeze({ updateOrderStatus });
}

module.exports = { createAdminOrderService };
