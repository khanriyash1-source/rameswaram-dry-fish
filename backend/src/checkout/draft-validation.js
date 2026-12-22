'use strict';

const { CheckoutError } = require('./errors');

const PAYMENT_METHODS = Object.freeze(['COD', 'RAZORPAY']);
const CURRENCY = 'INR';
const MAX_ITEMS = 100;
const MAX_ITEM_QUANTITY = 10;
const LIMITS = Object.freeze({
  uid: 128,
  id: 200,
  name: 100,
  phone: 30,
  street: 300,
  city: 100,
  state: 100,
  label: 50,
  notes: 500,
});

const DRAFT_FIELDS = Object.freeze([
  'paymentMethod',
  'currency',
  'items',
  'shippingAddress',
  'notes',
]);
const ITEM_FIELDS = Object.freeze(['productId', 'skuId', 'quantity']);
const ADDRESS_FIELDS = Object.freeze([
  'id',
  'name',
  'phone',
  'street',
  'city',
  'state',
  'pincode',
  'isDefault',
  'label',
]);
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const NOTES_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(code, field, message, details) {
  return new CheckoutError(code, message, {
    status: 400,
    field,
    ...(details === undefined ? {} : { details }),
  });
}

function rejectUnknownKeys(value, allowedFields, field) {
  const allowed = new Set(allowedFields);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      const safeKey = key
        .replace(/[\u0000-\u001F\u007F]/g, '?')
        .slice(0, 80);
      const path = field ? `${field}.${safeKey}` : safeKey;
      throw invalid('UNKNOWN_FIELD', path, `Unknown field: ${path}`);
    }
  }
}

function compareStrings(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function normalizeText(value, { field, code, required = true, maxLength }) {
  if (value === undefined || value === null) {
    if (required) throw invalid(code, field, `${field} is required`);
    return undefined;
  }
  if (typeof value !== 'string') {
    throw invalid(code, field, `${field} must be a string`);
  }
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (CONTROL_CHARACTERS.test(normalized)) {
    throw invalid(code, field, `${field} contains invalid characters`);
  }
  if (required && normalized === '') {
    throw invalid(code, field, `${field} must not be empty`);
  }
  if (normalized.length > maxLength) {
    throw invalid(code, field, `${field} must be at most ${maxLength} characters`);
  }
  return normalized;
}

function normalizeUid(uid) {
  if (typeof uid !== 'string') {
    throw invalid('INVALID_UID', 'uid', 'A verified user id is required');
  }
  const normalized = uid.trim();
  if (
    normalized === '' ||
    normalized.length > LIMITS.uid ||
    CONTROL_CHARACTERS.test(normalized)
  ) {
    throw invalid('INVALID_UID', 'uid', 'A valid verified user id is required');
  }
  return normalized;
}

function normalizeId(value, field, code) {
  if (typeof value !== 'string') {
    throw invalid(code, field, `${field} must be a string`);
  }
  const normalized = value.trim();
  if (normalized === '') {
    throw invalid(code, field, `${field} must not be empty`);
  }
  if (
    normalized === '.' ||
    normalized === '..' ||
    normalized.includes('/') ||
    normalized.includes('\\') ||
    normalized.length > LIMITS.id ||
    CONTROL_CHARACTERS.test(normalized)
  ) {
    throw invalid(code, field, `${field} is invalid`);
  }
  return normalized;
}

function normalizeItem(item, index) {
  const field = `items[${index}]`;
  if (!isPlainObject(item)) {
    throw invalid('INVALID_ITEM', field, `${field} must be an object`);
  }
  rejectUnknownKeys(item, ITEM_FIELDS, field);

  const productId = normalizeId(item.productId, `${field}.productId`, 'INVALID_PRODUCT_ID');
  const skuId = normalizeId(item.skuId, `${field}.skuId`, 'INVALID_SKU_ID');
  const quantity = item.quantity;

  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw invalid('INVALID_QUANTITY', `${field}.quantity`, 'Quantity must be a positive safe integer');
  }
  if (quantity > MAX_ITEM_QUANTITY) {
    throw invalid(
      'QUANTITY_LIMIT_EXCEEDED',
      `${field}.quantity`,
      `Quantity must not exceed ${MAX_ITEM_QUANTITY}`
    );
  }

  return Object.freeze({ productId, skuId, quantity });
}

function normalizeItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw invalid('INVALID_ITEMS', 'items', 'Items must be a non-empty array');
  }
  if (items.length > MAX_ITEMS) {
    throw invalid('TOO_MANY_ITEMS', 'items', `Items must not exceed ${MAX_ITEMS} entries`);
  }

  const normalized = Array.from(items, normalizeItem);
  const seen = new Set();
  for (let index = 0; index < normalized.length; index += 1) {
    const item = normalized[index];
    const key = JSON.stringify([item.productId, item.skuId]);
    if (seen.has(key)) {
      throw invalid(
        'DUPLICATE_ITEM',
        `items[${index}]`,
        'Duplicate product and SKU pair is not allowed',
        { productId: item.productId, skuId: item.skuId }
      );
    }
    seen.add(key);
  }

  normalized.sort(
    (left, right) =>
      compareStrings(left.productId, right.productId) ||
      compareStrings(left.skuId, right.skuId)
  );
  return Object.freeze(normalized);
}

function normalizeAddress(address) {
  if (!isPlainObject(address)) {
    throw invalid('INVALID_ADDRESS', 'shippingAddress', 'shippingAddress must be an object');
  }
  rejectUnknownKeys(address, ADDRESS_FIELDS, 'shippingAddress');

  const name = normalizeText(address.name, {
    field: 'shippingAddress.name',
    code: 'INVALID_ADDRESS',
    maxLength: LIMITS.name,
  });
  const phone = normalizeText(address.phone, {
    field: 'shippingAddress.phone',
    code: 'INVALID_ADDRESS',
    maxLength: LIMITS.phone,
  });
  if (!/^[+0-9().\-\s]+$/.test(phone)) {
    throw invalid('INVALID_ADDRESS', 'shippingAddress.phone', 'shippingAddress.phone is invalid');
  }
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw invalid(
      'INVALID_ADDRESS',
      'shippingAddress.phone',
      'shippingAddress.phone must contain 7 to 15 digits'
    );
  }

  const street = normalizeText(address.street, {
    field: 'shippingAddress.street',
    code: 'INVALID_ADDRESS',
    maxLength: LIMITS.street,
  });
  const city = normalizeText(address.city, {
    field: 'shippingAddress.city',
    code: 'INVALID_ADDRESS',
    maxLength: LIMITS.city,
  });
  const state = normalizeText(address.state, {
    field: 'shippingAddress.state',
    code: 'INVALID_ADDRESS',
    maxLength: LIMITS.state,
  });
  const pincode = normalizeText(address.pincode, {
    field: 'shippingAddress.pincode',
    code: 'INVALID_ADDRESS',
    maxLength: 6,
  });
  if (!/^[1-9][0-9]{5}$/.test(pincode)) {
    throw invalid('INVALID_ADDRESS', 'shippingAddress.pincode', 'shippingAddress.pincode is invalid');
  }

  if (address.id !== undefined && address.id !== null) {
    if (typeof address.id !== 'string') {
      throw invalid('INVALID_ADDRESS', 'shippingAddress.id', 'shippingAddress.id must be a string');
    }
    const normalizedId = address.id.trim();
    if (normalizedId.length > LIMITS.id || CONTROL_CHARACTERS.test(normalizedId)) {
      throw invalid('INVALID_ADDRESS', 'shippingAddress.id', 'shippingAddress.id is invalid');
    }
  }
  if (address.isDefault !== undefined && address.isDefault !== null && typeof address.isDefault !== 'boolean') {
    throw invalid('INVALID_ADDRESS', 'shippingAddress.isDefault', 'shippingAddress.isDefault must be a boolean');
  }

  let label;
  if (address.label !== undefined && address.label !== null) {
    if (typeof address.label !== 'string') {
      throw invalid('INVALID_ADDRESS', 'shippingAddress.label', 'shippingAddress.label must be a string');
    }
    label = normalizeText(address.label, {
      field: 'shippingAddress.label',
      code: 'INVALID_ADDRESS',
      required: false,
      maxLength: LIMITS.label,
    });
    if (label === '') label = undefined;
  }

  return Object.freeze({
    name,
    phone,
    street,
    city,
    state,
    pincode,
    ...(label === undefined ? {} : { label }),
  });
}

function normalizeNotes(notes) {
  if (notes === undefined || notes === null) return '';
  if (typeof notes !== 'string') {
    throw invalid('INVALID_NOTES', 'notes', 'notes must be a string');
  }
  const normalized = notes.replace(/\r\n?/g, '\n').trim();
  if (normalized.length > LIMITS.notes) {
    throw invalid('INVALID_NOTES', 'notes', `notes must be at most ${LIMITS.notes} characters`);
  }
  if (NOTES_CONTROL_CHARACTERS.test(normalized)) {
    throw invalid('INVALID_NOTES', 'notes', 'notes contains invalid characters');
  }
  return normalized;
}

function normalizeCheckoutDraft(draft) {
  if (!isPlainObject(draft)) {
    throw invalid('INVALID_DRAFT', 'draft', 'Checkout draft must be an object');
  }
  rejectUnknownKeys(draft, DRAFT_FIELDS, '');

  if (typeof draft.paymentMethod !== 'string') {
    throw invalid('INVALID_PAYMENT_METHOD', 'paymentMethod', 'paymentMethod must be COD or RAZORPAY');
  }
  const paymentMethod = draft.paymentMethod.trim();
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw invalid('INVALID_PAYMENT_METHOD', 'paymentMethod', 'paymentMethod must be COD or RAZORPAY');
  }

  if (typeof draft.currency !== 'string') {
    throw invalid('INVALID_CURRENCY', 'currency', 'currency must be INR');
  }
  const currency = draft.currency.trim();
  if (currency !== CURRENCY) {
    throw invalid('INVALID_CURRENCY', 'currency', 'currency must be INR');
  }

  const items = normalizeItems(draft.items);
  const shippingAddress = normalizeAddress(draft.shippingAddress);
  const notes = normalizeNotes(draft.notes);

  return Object.freeze({
    paymentMethod,
    currency,
    items,
    shippingAddress,
    notes,
  });
}

module.exports = {
  ADDRESS_FIELDS,
  CURRENCY,
  DRAFT_FIELDS,
  ITEM_FIELDS,
  LIMITS,
  MAX_ITEM_QUANTITY,
  MAX_ITEMS,
  PAYMENT_METHODS,
  normalizeAddress,
  normalizeCheckoutDraft,
  normalizeItems,
  normalizeNotes,
  normalizeUid,
};
