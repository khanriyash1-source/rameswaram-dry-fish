'use strict';

const crypto = require('crypto');
const {
  normalizeCheckoutDraft,
  normalizeUid,
} = require('./draft-validation');

function canonicalStringify(value) {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Cannot serialize a non-finite number');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new TypeError(`Cannot serialize value of type ${typeof value}`);
}

function buildDraftHashPayload(uid, draft) {
  const normalizedUid = normalizeUid(uid);
  const normalizedDraft = normalizeCheckoutDraft(draft);

  return {
    uid: normalizedUid,
    paymentMethod: normalizedDraft.paymentMethod,
    currency: normalizedDraft.currency,
    items: normalizedDraft.items.map((item) => ({
      productId: item.productId,
      skuId: item.skuId,
      quantity: item.quantity,
    })),
    shippingAddress: { ...normalizedDraft.shippingAddress },
    notes: normalizedDraft.notes,
  };
}

function hashPayload(payload) {
  return crypto
    .createHash('sha256')
    .update(canonicalStringify(payload), 'utf8')
    .digest('hex');
}

function computeDraftHash({ uid, draft } = {}) {
  return hashPayload(buildDraftHashPayload(uid, draft));
}

module.exports = {
  buildDraftHashPayload,
  canonicalStringify,
  computeDraftHash,
  hashPayload,
};
