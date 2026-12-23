'use strict';

const { CheckoutError } = require('./errors');

const CURRENCY = 'INR';
const DELIVERY_CHARGE_PAISE = 5000;
const FREE_DELIVERY_MIN_PAISE = 20000;
const DISCOUNT_PAISE = 0;

// TEMPORARY: free delivery for the ₹1 production test variant only while it is
// the sole line item, quantity 1, at the server-resolved test SKU price.
// Remove this exception when the test variant is removed or pricing returns to normal.
const TEMPORARY_TEST_PRODUCT_ID = '1';
const TEMPORARY_TEST_SKU_ID = '612f5e34-d406-4809-b92e-8ef24967f067';
const TEMPORARY_TEST_UNIT_PRICE_PAISE = 100;

function addPaise(left, right) {
  if (
    !Number.isSafeInteger(left) ||
    !Number.isSafeInteger(right) ||
    left < 0 ||
    right < 0 ||
    left > Number.MAX_SAFE_INTEGER - right
  ) {
    throw new CheckoutError('PRICING_OVERFLOW', 'Order amount exceeds the supported safe integer range', {
      status: 409,
    });
  }
  return left + right;
}

function multiplyPaise(unitPrice, quantity) {
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
    throw new CheckoutError(
      'INVALID_CATALOGUE_PRICE',
      'Product price must be a positive integer in paise',
      { status: 409 }
    );
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new CheckoutError('INVALID_QUANTITY', 'Quantity must be a positive safe integer', {
      status: 400,
    });
  }
  if (quantity > Math.floor(Number.MAX_SAFE_INTEGER / unitPrice)) {
    throw new CheckoutError('PRICING_OVERFLOW', 'Line amount exceeds the supported safe integer range', {
      status: 409,
    });
  }
  return unitPrice * quantity;
}

function calculateDeliveryCharge(subtotal) {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    throw new CheckoutError('INVALID_SUBTOTAL', 'Subtotal must be a non-negative safe integer', {
      status: 400,
    });
  }
  return subtotal >= FREE_DELIVERY_MIN_PAISE ? 0 : DELIVERY_CHARGE_PAISE;
}

function isTemporaryTestVariantFreeDelivery(items) {
  if (!Array.isArray(items) || items.length !== 1) return false;
  const item = items[0];
  return (
    item &&
    item.productId === TEMPORARY_TEST_PRODUCT_ID &&
    (item.canonicalProductId === undefined ||
      item.canonicalProductId === TEMPORARY_TEST_PRODUCT_ID) &&
    item.skuId === TEMPORARY_TEST_SKU_ID &&
    item.unitPrice === TEMPORARY_TEST_UNIT_PRICE_PAISE &&
    item.quantity === 1
  );
}

function calculatePricing(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CheckoutError('INVALID_ITEMS', 'Pricing requires at least one item', {
      status: 400,
      field: 'items',
    });
  }

  let subtotal = 0;
  const pricedItems = Array.from(items, (item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new CheckoutError('INVALID_ITEM', `items[${index}] must be an object`, {
        status: 400,
        field: `items[${index}]`,
      });
    }
    if (!Number.isSafeInteger(item.unitPrice) || item.unitPrice <= 0) {
      throw new CheckoutError(
        'INVALID_CATALOGUE_PRICE',
        'Product price must be a positive integer in paise',
        { status: 409, field: `items[${index}].unitPrice` }
      );
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new CheckoutError('INVALID_QUANTITY', 'Quantity must be a positive safe integer', {
        status: 400,
        field: `items[${index}].quantity`,
      });
    }

    const lineTotal = multiplyPaise(item.unitPrice, item.quantity);
    subtotal = addPaise(subtotal, lineTotal);

    return Object.freeze({
      productId: item.productId,
      skuId: item.skuId,
      productName: item.productName,
      productImage: item.productImage,
      weight: item.weight,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal,
    });
  });

  const deliveryCharge = isTemporaryTestVariantFreeDelivery(items)
    ? 0
    : calculateDeliveryCharge(subtotal);
  const discount = DISCOUNT_PAISE;
  const total = addPaise(subtotal, deliveryCharge);

  return Object.freeze({
    currency: CURRENCY,
    items: Object.freeze(pricedItems),
    subtotal,
    deliveryCharge,
    discount,
    total,
  });
}

module.exports = {
  CURRENCY,
  DELIVERY_CHARGE_PAISE,
  DISCOUNT_PAISE,
  FREE_DELIVERY_MIN_PAISE,
  addPaise,
  calculateDeliveryCharge,
  calculatePricing,
  multiplyPaise,
};
