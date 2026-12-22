'use strict';

const DEFAULT_CREATE_TIMEOUT_MS = 8000;
const DEFAULT_LOOKUP_PAGE_SIZE = 100;
const DEFAULT_MAX_LOOKUP_PAGES = 20;
const DEFINITIVE_REJECTION_STATUSES = new Set([400, 401, 403, 404, 422]);

function sanitizeCode(value, fallback) {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  return value.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64).toUpperCase();
}

function configureSdkTimeout(client, timeoutMs) {
  if (
    client &&
    client.api &&
    client.api.rq &&
    client.api.rq.defaults &&
    Number.isSafeInteger(timeoutMs) &&
    timeoutMs > 0
  ) {
    client.api.rq.defaults.timeout = timeoutMs;
  }
}

function classifyCreateError(error) {
  const rawStatus = error && (error.statusCode !== undefined ? error.statusCode : error.status);
  const statusCode = Number(rawStatus);
  const hasStatus = Number.isInteger(statusCode);
  const razorpayCode = error && error.error && typeof error.error.code === 'string'
    ? sanitizeCode(error.error.code, null)
    : null;

  if (hasStatus && DEFINITIVE_REJECTION_STATUSES.has(statusCode)) {
    return {
      classification: 'definitive',
      code: razorpayCode || `RAZORPAY_HTTP_${statusCode}`,
      statusCode,
    };
  }

  return {
    classification: 'uncertain',
    code: razorpayCode || sanitizeCode(error && error.code, 'RAZORPAY_UNCERTAIN'),
    statusCode: hasStatus ? statusCode : null,
  };
}

function validateCreatedOrder(order, expected) {
  if (!order || typeof order !== 'object' || typeof order.id !== 'string' || order.id.trim() === '') {
    return { ok: false, code: 'INVALID_CREATE_RESPONSE' };
  }
  if (!Number.isSafeInteger(order.amount) || order.amount !== expected.amount) {
    return { ok: false, code: 'RAZORPAY_AMOUNT_MISMATCH' };
  }
  if (order.currency !== expected.currency) {
    return { ok: false, code: 'RAZORPAY_CURRENCY_MISMATCH' };
  }
  if (order.receipt !== expected.receipt) {
    return { ok: false, code: 'RAZORPAY_RECEIPT_MISMATCH' };
  }
  if (
    !expected.notes ||
    !order.notes ||
    typeof order.notes !== 'object' ||
    Array.isArray(order.notes) ||
    order.notes.orderId !== expected.notes.orderId ||
    order.notes.uid !== expected.notes.uid
  ) {
    return { ok: false, code: 'RAZORPAY_NOTES_MISMATCH' };
  }
  return { ok: true, order };
}

function createRazorpayOrderGateway({
  razorpayClient,
  timeoutMs = DEFAULT_CREATE_TIMEOUT_MS,
  lookupPageSize = DEFAULT_LOOKUP_PAGE_SIZE,
  maxLookupPages = DEFAULT_MAX_LOOKUP_PAGES,
} = {}) {
  if (!razorpayClient || !razorpayClient.orders) {
    throw new TypeError('A Razorpay client with orders is required');
  }
  if (!razorpayClient.orders.create || !razorpayClient.orders.all) {
    throw new TypeError('Razorpay orders.create() and orders.all() are required');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('timeoutMs must be a positive integer');
  }
  if (!Number.isSafeInteger(lookupPageSize) || lookupPageSize <= 0 || lookupPageSize > 100) {
    throw new TypeError('lookupPageSize must be between 1 and 100');
  }
  if (!Number.isSafeInteger(maxLookupPages) || maxLookupPages <= 0) {
    throw new TypeError('maxLookupPages must be a positive integer');
  }

  configureSdkTimeout(razorpayClient, timeoutMs);

  async function createOrder({ amount, currency, receipt, notes }) {
    try {
      const order = await razorpayClient.orders.create({
        amount,
        currency,
        receipt,
        notes,
      });
      const validation = validateCreatedOrder(order, { amount, currency, receipt, notes });
      if (!validation.ok) {
        return {
          ok: false,
          classification: 'uncertain',
          code: validation.code,
          statusCode: null,
        };
      }
      return { ok: true, order };
    } catch (error) {
      return { ok: false, ...classifyCreateError(error) };
    }
  }

  function gatewayError(error, fallback) {
    const rawStatus = error && (error.statusCode !== undefined ? error.statusCode : error.status);
    const statusCode = Number(rawStatus);
    return {
      ok: false,
      code: sanitizeCode(
        error && (error.code || (error.error && error.error.code)),
        fallback
      ),
      statusCode: Number.isInteger(statusCode) ? statusCode : null,
    };
  }

  async function fetchPayment(paymentId) {
    if (typeof paymentId !== 'string' || paymentId.trim() === '') {
      return { ok: false, code: 'INVALID_PAYMENT_ID', statusCode: 400 };
    }
    if (!razorpayClient.payments || typeof razorpayClient.payments.fetch !== 'function') {
      return { ok: false, code: 'PAYMENTS_API_UNAVAILABLE', statusCode: null };
    }
    try {
      const payment = await razorpayClient.payments.fetch(paymentId);
      if (!payment || typeof payment !== 'object' || Array.isArray(payment)) {
        return { ok: false, code: 'INVALID_PAYMENT_RESPONSE', statusCode: null };
      }
      return { ok: true, payment };
    } catch (error) {
      return gatewayError(error, 'PAYMENT_FETCH_FAILED');
    }
  }

  async function capturePayment({ paymentId, amount, currency }) {
    if (typeof paymentId !== 'string' || paymentId.trim() === '') {
      return { ok: false, code: 'INVALID_PAYMENT_ID', statusCode: 400 };
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return { ok: false, code: 'INVALID_CAPTURE_AMOUNT', statusCode: 400 };
    }
    if (currency !== 'INR') {
      return { ok: false, code: 'INVALID_CAPTURE_CURRENCY', statusCode: 400 };
    }
    if (!razorpayClient.payments || typeof razorpayClient.payments.capture !== 'function') {
      return { ok: false, code: 'PAYMENTS_API_UNAVAILABLE', statusCode: null };
    }
    try {
      const payment = await razorpayClient.payments.capture(paymentId, amount, currency);
      if (!payment || typeof payment !== 'object' || Array.isArray(payment)) {
        return { ok: false, code: 'INVALID_CAPTURE_RESPONSE', statusCode: null };
      }
      return { ok: true, payment };
    } catch (error) {
      return gatewayError(error, 'PAYMENT_CAPTURE_FAILED');
    }
  }

  async function fetchOrder(orderId) {
    if (typeof orderId !== 'string' || orderId.trim() === '') {
      return { ok: false, code: 'INVALID_ORDER_ID', statusCode: 400 };
    }
    if (!razorpayClient.orders || typeof razorpayClient.orders.fetch !== 'function') {
      return { ok: false, code: 'ORDERS_API_UNAVAILABLE', statusCode: null };
    }
    try {
      const order = await razorpayClient.orders.fetch(orderId);
      if (!order || typeof order !== 'object' || Array.isArray(order)) {
        return { ok: false, code: 'INVALID_ORDER_RESPONSE', statusCode: null };
      }
      return { ok: true, order };
    } catch (error) {
      return gatewayError(error, 'ORDER_FETCH_FAILED');
    }
  }

  async function fetchOrderPayments(orderId) {
    if (typeof orderId !== 'string' || orderId.trim() === '') {
      return { ok: false, code: 'INVALID_ORDER_ID', statusCode: 400 };
    }
    if (!razorpayClient.orders || typeof razorpayClient.orders.fetchPayments !== 'function') {
      return { ok: false, code: 'ORDERS_API_UNAVAILABLE', statusCode: null };
    }
    try {
      const collection = await razorpayClient.orders.fetchPayments(orderId);
      if (!collection || !Array.isArray(collection.items)) {
        return { ok: false, code: 'INVALID_ORDER_PAYMENTS_RESPONSE', statusCode: null };
      }
      return { ok: true, payments: collection.items };
    } catch (error) {
      return gatewayError(error, 'ORDER_PAYMENTS_FETCH_FAILED');
    }
  }

  async function findOrdersByReceipt({ receipt, from, to }) {
    const orders = [];
    let skip = 0;
    let pages = 0;

    try {
      while (pages < maxLookupPages) {
        const page = await razorpayClient.orders.all({
          receipt,
          from,
          to,
          count: lookupPageSize,
          skip,
        });
        pages += 1;
        if (!page || !Array.isArray(page.items)) {
          return { ok: false, code: 'LOOKUP_INVALID_RESPONSE', orders, pages };
        }

        orders.push(...page.items);
        if (page.items.length < lookupPageSize) {
          return { ok: true, orders, pages };
        }
        skip += page.items.length;
      }
      return { ok: false, code: 'LOOKUP_PAGINATION_LIMIT', orders, pages };
    } catch (error) {
      return {
        ok: false,
        code: sanitizeCode(error && (error.code || (error.error && error.error.code)), 'LOOKUP_FAILED'),
        orders,
        pages,
      };
    }
  }

  return Object.freeze({
    createOrder,
    findOrdersByReceipt,
    fetchPayment,
    capturePayment,
    fetchOrder,
    fetchOrderPayments,
  });
}

module.exports = {
  DEFAULT_CREATE_TIMEOUT_MS,
  DEFAULT_LOOKUP_PAGE_SIZE,
  DEFAULT_MAX_LOOKUP_PAGES,
  classifyCreateError,
  createRazorpayOrderGateway,
  validateCreatedOrder,
};
