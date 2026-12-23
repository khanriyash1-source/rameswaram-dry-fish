'use strict';

const { CheckoutError } = require('./errors');
const {
  normalizeCheckoutDraft,
  normalizeUid,
} = require('./draft-validation');
const { calculatePricing } = require('./pricing');
const { computeDraftHash } = require('./draft-hash');

function isProductEnabled(product) {
  const flag = product.isEnabled !== undefined && product.isEnabled !== null
    ? product.isEnabled
    : product.enabled;
  if (flag === undefined || flag === null) return true;
  return flag === true;
}

function addLookupKey(map, key, product) {
  if (typeof key !== 'string' || key.trim() === '') return;
  const normalizedKey = key.trim();
  const existing = map.get(normalizedKey);
  if (existing && existing !== product) {
    throw new CheckoutError('CATALOGUE_INVALID', 'Duplicate catalogue product identifier', {
      status: 409,
      details: { productId: normalizedKey },
    });
  }
  map.set(normalizedKey, product);
}

function indexProducts(products) {
  if (!Array.isArray(products)) {
    throw new TypeError('productRepository.getByIds() must return an array');
  }
  const map = new Map();
  for (const product of products) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) continue;
    addLookupKey(map, product.id, product);
    addLookupKey(map, product.docId, product);
  }
  return map;
}

function productDisplayFields(product, sku) {
  const productName = typeof product.name === 'string' ? product.name.trim() : '';
  const weight = typeof sku.weight === 'string' ? sku.weight.trim() : '';
  const firstImage = Array.isArray(product.images) && typeof product.images[0] === 'string'
    ? product.images[0].trim()
    : '';
  return {
    productName,
    productImage: firstImage,
    weight,
  };
}

function resolveLineItem(item, productsById) {
  const product = productsById.get(item.productId);
  if (!product) {
    throw new CheckoutError('PRODUCT_NOT_FOUND', `Product not found: ${item.productId}`, {
      status: 404,
      field: 'items',
      details: { productId: item.productId },
    });
  }
  if (!isProductEnabled(product)) {
    throw new CheckoutError('PRODUCT_UNAVAILABLE', `Product is not available: ${item.productId}`, {
      status: 409,
      field: 'items',
      details: { productId: item.productId },
    });
  }
  if (!Array.isArray(product.skus)) {
    throw new CheckoutError('CATALOGUE_INVALID', 'Product variants are missing', {
      status: 409,
      details: { productId: item.productId },
    });
  }

  const skuById = new Map();
  for (const candidate of product.skus) {
    if (
      !candidate ||
      typeof candidate !== 'object' ||
      typeof candidate.id !== 'string' ||
      candidate.id.trim() === ''
    ) {
      continue;
    }
    const skuId = candidate.id.trim();
    if (skuById.has(skuId)) {
      throw new CheckoutError('CATALOGUE_INVALID', 'Product contains duplicate SKU identifiers', {
        status: 409,
        details: { productId: item.productId, skuId },
      });
    }
    skuById.set(skuId, candidate);
  }

  const sku = skuById.get(item.skuId);
  if (!sku) {
    throw new CheckoutError('SKU_NOT_FOUND', `SKU not found: ${item.skuId}`, {
      status: 404,
      field: 'items',
      details: { productId: item.productId, skuId: item.skuId },
    });
  }
  const skuAvailable =
    sku.isAvailable !== undefined ? sku.isAvailable : sku.available;
  if (skuAvailable !== true) {
    throw new CheckoutError('SKU_UNAVAILABLE', `SKU is not available: ${item.skuId}`, {
      status: 409,
      field: 'items',
      details: { productId: item.productId, skuId: item.skuId },
    });
  }
  if (!Number.isSafeInteger(sku.stock) || sku.stock < 0) {
    throw new CheckoutError('CATALOGUE_INVALID', 'SKU stock is invalid', {
      status: 409,
      details: { productId: item.productId, skuId: item.skuId },
    });
  }
  if (item.quantity > sku.stock) {
    throw new CheckoutError('INSUFFICIENT_STOCK', `Only ${sku.stock} unit(s) available for ${item.skuId}`, {
      status: 409,
      field: 'items',
      details: {
        productId: item.productId,
        skuId: item.skuId,
        requestedQuantity: item.quantity,
        availableStock: sku.stock,
      },
    });
  }
  if (!Number.isSafeInteger(sku.price) || sku.price <= 0) {
    throw new CheckoutError('INVALID_CATALOGUE_PRICE', 'Product price must be a positive integer in paise', {
      status: 409,
      details: { productId: item.productId, skuId: item.skuId },
    });
  }

  return {
    productId: item.productId,
    canonicalProductId:
      typeof product.docId === 'string' && product.docId.trim() !== ''
        ? product.docId.trim()
        : product.id,
    skuId: item.skuId,
    ...productDisplayFields(product, sku),
    unitPrice: sku.price,
    quantity: item.quantity,
  };
}

function createCheckoutPricingService({ productRepository } = {}) {
  if (!productRepository || typeof productRepository.getByIds !== 'function') {
    throw new TypeError('A productRepository with getByIds() is required');
  }

  async function priceDraft({ uid, draft } = {}) {
    const normalizedUid = normalizeUid(uid);
    const normalizedDraft = normalizeCheckoutDraft(draft);

    const productIds = [...new Set(normalizedDraft.items.map((item) => item.productId))];
    const products = await productRepository.getByIds(productIds);
    const productsById = indexProducts(products);

    const resolvedItems = normalizedDraft.items.map((item) =>
      resolveLineItem(item, productsById)
    );
    const seenCanonicalItems = new Set();
    for (const [index, item] of resolvedItems.entries()) {
      const key = JSON.stringify([item.canonicalProductId, item.skuId]);
      if (seenCanonicalItems.has(key)) {
        throw new CheckoutError(
          'DUPLICATE_ITEM',
          'Duplicate product and SKU pair is not allowed',
          {
            status: 400,
            field: `items[${index}]`,
            details: { productId: item.productId, skuId: item.skuId },
          }
        );
      }
      seenCanonicalItems.add(key);
    }
    const pricing = calculatePricing(resolvedItems);
    const draftHash = computeDraftHash({ uid: normalizedUid, draft: normalizedDraft });

    return Object.freeze({
      uid: normalizedUid,
      draft: normalizedDraft,
      pricing,
      draftHash,
    });
  }

  return Object.freeze({ priceDraft });
}

module.exports = {
  createCheckoutPricingService,
  indexProducts,
  isProductEnabled,
  resolveLineItem,
};
