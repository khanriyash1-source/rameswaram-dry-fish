'use strict';

const crypto = require('crypto');

const MAX_SIGNATURE_LENGTH = 256;
const MAX_ID_LENGTH = 200;
const HEX_SIGNATURE_PATTERN = /^[0-9a-f]+$/i;

function isNonEmptyString(value, maxLength = MAX_ID_LENGTH) {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.length <= maxLength &&
    !/[\u0000-\u001F\u007F]/.test(value)
  );
}

function safeEqualHex(expectedHex, receivedHex) {
  if (typeof expectedHex !== 'string' || typeof receivedHex !== 'string') return false;
  if (receivedHex.length > MAX_SIGNATURE_LENGTH || expectedHex.length > MAX_SIGNATURE_LENGTH) {
    return false;
  }
  if (!HEX_SIGNATURE_PATTERN.test(receivedHex) || !HEX_SIGNATURE_PATTERN.test(expectedHex)) {
    return false;
  }
  const expected = Buffer.from(expectedHex, 'utf8');
  const received = Buffer.from(receivedHex.toLowerCase(), 'utf8');
  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}

function computePaymentSignature({ razorpayOrderId, razorpayPaymentId, keySecret }) {
  if (!isNonEmptyString(razorpayOrderId) || !isNonEmptyString(razorpayPaymentId)) {
    throw new TypeError('razorpayOrderId and razorpayPaymentId must be non-empty strings');
  }
  if (!isNonEmptyString(keySecret, 512)) {
    throw new TypeError('keySecret must be a non-empty string');
  }
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
}

function verifyPaymentSignature({
  razorpayOrderId,
  razorpayPaymentId,
  signature,
  keySecret,
}) {
  if (
    !isNonEmptyString(razorpayOrderId) ||
    !isNonEmptyString(razorpayPaymentId) ||
    !isNonEmptyString(signature, MAX_SIGNATURE_LENGTH) ||
    !isNonEmptyString(keySecret, 512)
  ) {
    return false;
  }
  const expected = computePaymentSignature({ razorpayOrderId, razorpayPaymentId, keySecret });
  return safeEqualHex(expected, signature);
}

function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (
    !rawBody ||
    (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) ||
    !isNonEmptyString(signature, MAX_SIGNATURE_LENGTH) ||
    !isNonEmptyString(webhookSecret, 512)
  ) {
    return false;
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = crypto.createHmac('sha256', webhookSecret).update(bodyBuffer).digest('hex');
  return safeEqualHex(expected, signature);
}

function isValidWebhookEventId(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[A-Za-z0-9_.:-]+$/.test(value)
  );
}

module.exports = {
  computePaymentSignature,
  isValidWebhookEventId,
  safeEqualHex,
  verifyPaymentSignature,
  verifyWebhookSignature,
};
