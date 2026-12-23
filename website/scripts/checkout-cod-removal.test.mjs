import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(resolve(root, relative), 'utf8');

test('checkout API supports Razorpay only and has no COD creation call', () => {
  const api = read('src/lib/checkout-api.ts');
  assert.match(api, /export type CheckoutPaymentMethod = 'RAZORPAY';/);
  assert.doesNotMatch(api, /createCodCheckout|create-cod-order|CodOrderData/);
  assert.doesNotMatch(api, /\/create-cod-order/);
});

test('checkout page renders no COD option or branch', () => {
  const page = read('src/app/checkout/page.tsx');
  assert.doesNotMatch(page, /Cash on Delivery|COD/);
  assert.match(page, /paymentMethod: 'RAZORPAY'/);
  assert.match(page, /Place Order & Pay/);
});

test('website FAQ no longer advertises COD', () => {
  const faqs = read('src/app/faqs/page.tsx');
  assert.doesNotMatch(faqs, /\bCOD\b|Cash on Delivery/);
});

test('historical COD orders remain readable in order views', () => {
  const firestore = read('src/lib/firestore.ts');
  const orderDetail = read('src/app/orders/[id]/page.tsx');
  const orders = read('src/app/orders/page.tsx');
  const status = read('src/lib/checkout-api.ts');
  assert.match(firestore, /paymentMethod: 'COD' \| 'RAZORPAY'/);
  assert.match(orderDetail, /order\.paymentMethod === 'COD'/);
  assert.match(orders, /order\.paymentMethod === 'COD'/);
  assert.match(status, /'COD_PENDING'/);
  assert.match(status, /'COD_COLLECTED'/);
});
