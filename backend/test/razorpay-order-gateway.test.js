'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_CREATE_TIMEOUT_MS,
  classifyCreateError,
  createRazorpayOrderGateway,
  validateCreatedOrder,
} = require('../src/checkout/razorpay-order-gateway');

function makeClient({ create, all } = {}) {
  return {
    api: { rq: { defaults: {} } },
    orders: {
      create: create || (async () => ({
        id: 'order_A',
        amount: 11500,
        currency: 'INR',
        receipt: 'rdf_x',
        notes: { orderId: 'order-1', uid: 'user-1' },
      })),
      all: all || (async () => ({ items: [] })),
    },
  };
}

test('gateway configures the SDK timeout and sends only server-derived order fields', async () => {
  const calls = [];
  const client = makeClient({
    create: async (options) => {
      calls.push(options);
      return {
        id: 'order_A',
        amount: 11500,
        currency: 'INR',
        receipt: 'rdf_x',
        notes: { orderId: 'order-1', uid: 'user-1' },
      };
    },
  });
  const gateway = createRazorpayOrderGateway({ razorpayClient: client, timeoutMs: 8000 });

  const result = await gateway.createOrder({
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  });

  assert.equal(client.api.rq.defaults.timeout, DEFAULT_CREATE_TIMEOUT_MS);
  assert.deepEqual(calls, [{
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  }]);
  assert.equal(result.ok, true);
  assert.equal(result.order.id, 'order_A');
});

test('configuring the gateway does not change another Razorpay client timeout', () => {
  const legacyClient = makeClient();
  legacyClient.api.rq.defaults.timeout = 12345;
  const checkoutClient = makeClient();

  createRazorpayOrderGateway({ razorpayClient: checkoutClient, timeoutMs: 8000 });

  assert.equal(checkoutClient.api.rq.defaults.timeout, 8000);
  assert.equal(legacyClient.api.rq.defaults.timeout, 12345);
});

test('gateway rejects invalid create responses without accepting client amounts', async () => {
  const client = makeClient({
    create: async () => ({
      id: 'order_A',
      amount: 1,
      currency: 'INR',
      receipt: 'rdf_x',
      notes: { orderId: 'order-1', uid: 'user-1' },
    }),
  });
  const gateway = createRazorpayOrderGateway({ razorpayClient: client });
  const result = await gateway.createOrder({
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  });

  assert.deepEqual(result, {
    ok: false,
    classification: 'uncertain',
    code: 'RAZORPAY_AMOUNT_MISMATCH',
    statusCode: null,
  });
});

test('gateway treats create responses with mismatched notes as uncertain', async () => {
  const client = makeClient({
    create: async () => ({
      id: 'order_A',
      amount: 11500,
      currency: 'INR',
      receipt: 'rdf_x',
      notes: { orderId: 'order-1', uid: 'other-user' },
    }),
  });
  const gateway = createRazorpayOrderGateway({ razorpayClient: client });
  const result = await gateway.createOrder({
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  });

  assert.deepEqual(result, {
    ok: false,
    classification: 'uncertain',
    code: 'RAZORPAY_NOTES_MISMATCH',
    statusCode: null,
  });
});

test('validateCreatedOrder checks ID, integer amount, currency, receipt, and notes', () => {
  const expected = {
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  };
  const base = {
    id: 'o',
    amount: 11500,
    currency: 'INR',
    receipt: 'rdf_x',
    notes: { orderId: 'order-1', uid: 'user-1' },
  };
  assert.equal(validateCreatedOrder(null, expected).ok, false);
  assert.equal(validateCreatedOrder({ ...base, id: '' }, expected).ok, false);
  assert.equal(validateCreatedOrder({ ...base, amount: 1 }, expected).code, 'RAZORPAY_AMOUNT_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, amount: '11500' }, expected).code, 'RAZORPAY_AMOUNT_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, amount: undefined }, expected).code, 'RAZORPAY_AMOUNT_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, currency: 'USD' }, expected).code, 'RAZORPAY_CURRENCY_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, receipt: 'other' }, expected).code, 'RAZORPAY_RECEIPT_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, notes: undefined }, expected).code, 'RAZORPAY_NOTES_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, notes: { orderId: 'other', uid: 'user-1' } }, expected).code, 'RAZORPAY_NOTES_MISMATCH');
  assert.equal(validateCreatedOrder({ ...base, notes: { orderId: 'order-1', uid: 'other' } }, expected).code, 'RAZORPAY_NOTES_MISMATCH');
  assert.equal(validateCreatedOrder(base, expected).ok, true);
});

test('definitive structured 4xx errors are classified as definitive', () => {
  for (const statusCode of [400, 401, 403, 404, 422]) {
    const result = classifyCreateError({
      statusCode,
      error: { code: 'BAD_REQUEST_ERROR' },
    });
    assert.equal(result.classification, 'definitive');
    assert.equal(result.statusCode, statusCode);
  }
});

test('5xx, 429, 408, network, and ambiguous errors remain uncertain', () => {
  for (const error of [
    { statusCode: 500, error: { code: 'SERVER_ERROR' } },
    { statusCode: 503, error: { code: 'SERVER_ERROR' } },
    { statusCode: 429, error: { code: 'RATE_LIMITED' } },
    { statusCode: 408, error: { code: 'TIMEOUT' } },
    { code: 'ECONNABORTED', message: 'timeout' },
    { code: 'ECONNRESET' },
    { error: { code: 'AMBIGUOUS' } },
  ]) {
    assert.equal(classifyCreateError(error).classification, 'uncertain');
  }
});

test('lookup paginates with count 100 and skip advancing by returned records', async () => {
  const calls = [];
  const firstPage = Array.from({ length: 100 }, (_, index) => ({ id: `o${index}` }));
  const secondPage = [{ id: 'o100' }];
  const client = makeClient({
    all: async (params) => {
      calls.push(params);
      return { items: calls.length === 1 ? firstPage : secondPage };
    },
  });
  const gateway = createRazorpayOrderGateway({ razorpayClient: client });
  const result = await gateway.findOrdersByReceipt({
    receipt: 'rdf_x',
    from: 100,
    to: 200,
  });

  assert.equal(result.ok, true);
  assert.equal(result.orders.length, 101);
  assert.deepEqual(calls.map((call) => call.skip), [0, 100]);
  assert.deepEqual(calls.map((call) => call.count), [100, 100]);
  assert.equal(calls[0].receipt, 'rdf_x');
  assert.equal(calls[0].from, 100);
  assert.equal(calls[0].to, 200);
});

test('lookup treats a page shorter than 100 as final even when empty', async () => {
  const client = makeClient({ all: async () => ({ items: [] }) });
  const gateway = createRazorpayOrderGateway({ razorpayClient: client });
  const result = await gateway.findOrdersByReceipt({ receipt: 'rdf_x', from: 1, to: 2 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.orders, []);
});

test('lookup failures and incomplete pagination are not complete empty results', async () => {
  const failing = createRazorpayOrderGateway({
    razorpayClient: makeClient({ all: async () => { throw { code: 'LOOKUP_FAILED' }; } }),
  });
  const failed = await failing.findOrdersByReceipt({ receipt: 'rdf_x', from: 1, to: 2 });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'LOOKUP_FAILED');

  const limited = createRazorpayOrderGateway({
    razorpayClient: makeClient({
      all: async () => ({ items: Array.from({ length: 100 }, (_, index) => ({ id: `o${index}` })) }),
    }),
    maxLookupPages: 2,
  });
  const incomplete = await limited.findOrdersByReceipt({ receipt: 'rdf_x', from: 1, to: 2 });
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.code, 'LOOKUP_PAGINATION_LIMIT');
});

test('gateway constructor rejects missing or malformed dependencies', () => {
  assert.throws(() => createRazorpayOrderGateway(), TypeError);
  assert.throws(() => createRazorpayOrderGateway({ razorpayClient: {} }), TypeError);
  assert.throws(
    () => createRazorpayOrderGateway({ razorpayClient: makeClient(), timeoutMs: 0 }),
    TypeError
  );
  assert.throws(
    () => createRazorpayOrderGateway({ razorpayClient: makeClient(), lookupPageSize: 101 }),
    TypeError
  );
});
