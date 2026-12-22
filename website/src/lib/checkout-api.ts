import { auth } from './firebase';

export type CheckoutPaymentMethod = 'RAZORPAY' | 'COD';

export interface CheckoutDraftItem {
  productId: string;
  skuId: string;
  quantity: number;
}

export interface CheckoutDraftAddress {
  name: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  pincode: string;
}

export interface CheckoutDraft {
  paymentMethod: CheckoutPaymentMethod;
  currency: 'INR';
  items: CheckoutDraftItem[];
  shippingAddress: CheckoutDraftAddress;
  notes: string;
}

export interface PaymentInitData {
  orderId: string;
  razorpayOrderId: string;
  amount: number;
  currency: string;
  keyId: string;
}

export interface PaymentVerifiedData {
  state: 'FINALIZED';
  orderId: string;
  razorpayOrderId: string;
  paymentId: string;
  paymentMethod: 'RAZORPAY';
  paymentStatus: 'PAID';
  orderStatus: string;
  total: number;
  currency: string;
  alreadyFinalized?: boolean;
  order?: Record<string, unknown> | null;
}

export interface CodOrderData {
  state: 'COD_PENDING' | 'COD_COLLECTED';
  orderId: string;
  orderNumber: string;
  paymentMethod: 'COD';
  paymentStatus: 'PENDING' | 'PAID';
  orderStatus: string;
  total: number;
  currency: string;
  order?: Record<string, unknown>;
}

export interface OrderStatusData {
  state:
    | 'PENDING'
    | 'FINALIZED'
    | 'FAILED'
    | 'RECONCILIATION'
    | 'PAYMENT_CAPTURED'
    | 'PAYMENT_AUTHORIZED'
    | 'COD_PENDING'
    | 'COD_COLLECTED'
    | string;
  orderId: string;
  paymentMethod?: CheckoutPaymentMethod;
  paymentStatus?: string;
  orderStatus?: string | null;
  total?: number;
  currency?: string;
  retryAfterMs?: number;
  retryable?: boolean;
  reason?: string | null;
  capturedPaymentId?: string | null;
  action?: string;
}

const NON_RETRYABLE_CHECKOUT_CODES = new Set([
  'ANDROID_UPDATE_REQUIRED',
  'CHECKOUT_MAINTENANCE',
  'LEGACY_CHECKOUT_MAINTENANCE',
  'LEGACY_CHECKOUT_RETIRED',
]);

export class CheckoutApiError extends Error {
  status: number;
  code: string;
  field?: string;
  details?: unknown;
  retryAfterMs?: number;
  playStoreUrl?: string;
  private readonly retryableOverride?: boolean;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      field?: string;
      details?: unknown;
      retryAfterMs?: number;
      retryable?: boolean;
      playStoreUrl?: string;
    } = {}
  ) {
    super(message);
    this.name = 'CheckoutApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'CHECKOUT_REQUEST_FAILED';
    this.field = options.field;
    this.details = options.details;
    this.retryAfterMs = options.retryAfterMs;
    this.retryableOverride = options.retryable;
    this.playStoreUrl =
      options.playStoreUrl && options.playStoreUrl.startsWith('https://')
        ? options.playStoreUrl
        : undefined;
  }

  get retryable(): boolean {
    if (this.status === 426 || NON_RETRYABLE_CHECKOUT_CODES.has(this.code)) return false;
    if (this.retryableOverride !== undefined) return this.retryableOverride;
    return (
      this.status === 503 ||
      this.status === 202 ||
      this.code === 'PAYMENT_VERIFICATION_PENDING' ||
      this.code === 'PAYMENT_CAPTURE_PENDING' ||
      this.code === 'PAYMENT_INIT_PENDING' ||
      this.code === 'INTENT_CREATING'
    );
  }
}

function apiBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_API_BASE_URL || '').trim();
  if (!raw) {
    throw new CheckoutApiError('Checkout service is not configured', {
      code: 'CHECKOUT_NOT_CONFIGURED',
    });
  }
  return raw.replace(/\/+$/, '');
}

async function authToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new CheckoutApiError('Please sign in to continue', {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  }
  try {
    return await currentUser.getIdToken();
  } catch {
    throw new CheckoutApiError('Could not refresh your sign-in session. Please sign in again.', {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function checkoutRequest<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const token = await authToken();
  const url = `${apiBaseUrl()}/checkout${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new CheckoutApiError('Could not reach the checkout service. Please check your connection.', {
      code: 'NETWORK_ERROR',
    });
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  const payload = isRecord(json) ? json : null;

  if (!response.ok || !payload || payload.success === false) {
    const details = isRecord(payload?.details) ? payload.details : undefined;
    const retryAfterMs =
      (payload && Number(payload.retryAfterMs)) ||
      (details && Number(details.retryAfterMs)) ||
      undefined;
    const retryable =
      typeof payload?.retryable === 'boolean'
        ? payload.retryable
        : typeof details?.retryable === 'boolean'
          ? details.retryable
          : undefined;
    const playStoreUrl =
      (payload && typeof payload.playStoreUrl === 'string' && payload.playStoreUrl) ||
      (details && typeof details.playStoreUrl === 'string' && details.playStoreUrl) ||
      undefined;
    throw new CheckoutApiError(
      (payload && typeof payload.message === 'string' && payload.message) ||
        `Checkout request failed (${response.status})`,
      {
        status: response.status,
        code: (payload && typeof payload.code === 'string' && payload.code) || 'CHECKOUT_REQUEST_FAILED',
        field: payload && typeof payload.field === 'string' ? payload.field : undefined,
        details: payload?.details,
        retryAfterMs,
        retryable,
        playStoreUrl,
      }
    );
  }

  return payload.data as T;
}

export function createUuidV4(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new CheckoutApiError('Secure random generation is unavailable', {
      code: 'SECURE_RANDOM_UNAVAILABLE',
    });
  }
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createPaymentIntent(input: {
  orderId: string;
  draft: CheckoutDraft;
}): Promise<PaymentInitData> {
  return checkoutRequest<PaymentInitData>('/create-payment', {
    method: 'POST',
    body: input,
  });
}

export async function verifyCheckoutPayment(input: {
  orderId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<PaymentVerifiedData> {
  return checkoutRequest<PaymentVerifiedData>('/verify-payment', {
    method: 'POST',
    body: input,
  });
}

export async function createCodCheckout(input: {
  orderId: string;
  draft: CheckoutDraft;
}): Promise<CodOrderData> {
  return checkoutRequest<CodOrderData>('/create-cod-order', {
    method: 'POST',
    body: input,
  });
}

export async function getCheckoutStatus(orderId: string): Promise<OrderStatusData> {
  return checkoutRequest<OrderStatusData>(`/${encodeURIComponent(orderId)}/status`);
}
