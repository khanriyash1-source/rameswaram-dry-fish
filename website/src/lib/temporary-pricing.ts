// TEMPORARY: mirrors the backend's ₹1 test-variant free-delivery exception for UI display.
// Remove this exception when the backend exception is removed.
export const TEMPORARY_TEST_PRODUCT_ID = '1';
export const TEMPORARY_TEST_SKU_ID = '612f5e34-d406-4809-b92e-8ef24967f067';
export const TEMPORARY_TEST_UNIT_PRICE_PAISE = 100;

export interface TemporaryTestPricingItem {
  productId: string;
  selectedSkuId: string;
  price: number;
  quantity: number;
}

export function isTemporaryTestVariantFreeDelivery(
  items: TemporaryTestPricingItem[]
): boolean {
  if (items.length !== 1) return false;
  const item = items[0];
  return (
    item.productId === TEMPORARY_TEST_PRODUCT_ID &&
    item.selectedSkuId === TEMPORARY_TEST_SKU_ID &&
    item.price === TEMPORARY_TEST_UNIT_PRICE_PAISE &&
    item.quantity === 1
  );
}
