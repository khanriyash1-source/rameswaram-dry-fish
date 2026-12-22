// src/app/checkout/page.tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/FirebaseAuthProvider';
import {
  getUserCart,
  Address,
  CartItem,
  getUserAddresses,
  clearUserCart,
} from '@/lib/firestore';
import {
  CheckoutApiError,
  CheckoutDraft,
  CheckoutPaymentMethod,
  PaymentInitData,
  createCodCheckout,
  createPaymentIntent,
  createUuidV4,
  delay,
  getCheckoutStatus,
  verifyCheckoutPayment,
} from '@/lib/checkout-api';
import { formatPaise } from '@/lib/money';
import { ShieldCheck, MapPin, CreditCard, Loader2 } from 'lucide-react';
import Script from 'next/script';

interface RazorpaySuccessResponse {
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  razorpay_signature?: string;
}

interface RazorpayFailureResponse {
  error?: { description?: string };
}

interface RazorpayInstance {
  on(event: string, handler: (response: RazorpayFailureResponse) => void): void;
  open(): void;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpaySuccessResponse) => void;
  prefill: { name: string; email: string; contact: string };
  notes: { address: string };
  theme: { color: string };
  modal: { ondismiss: () => void };
}

interface RazorpayConstructor {
  new (options: RazorpayOptions): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

function errorMessage(error: unknown, orderId?: string): string {
  const message =
    error instanceof Error && error.message
      ? error.message
      : 'Something went wrong while placing your order.';
  if (!orderId || message.includes(orderId)) return message;
  return `${message} Order reference: ${orderId}`;
}

function isRetryable(error: unknown): boolean {
  return error instanceof CheckoutApiError && error.retryable;
}

function isTerminalCheckoutError(error: unknown): boolean {
  return (
    error instanceof CheckoutApiError &&
    [
      'INTENT_FAILED',
      'INTENT_STATE_INVALID',
      'ORDER_NOT_FOUND',
      'ORDER_ID_CONFLICT',
      'PAYMENT_METHOD_CONFLICT',
      'PAYMENT_FAILED',
      'PAYMENT_RECONCILIATION',
    ].includes(error.code)
  );
}

const CHECKOUT_ATTEMPT_STORAGE_KEY = 'rameswaram-checkout-attempt-v1';

interface StoredCheckoutAttempt {
  key: string;
  orderId: string;
}

function readStoredAttempt(): StoredCheckoutAttempt | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY) || 'null');
    if (
      typeof raw === 'object' &&
      raw !== null &&
      typeof (raw as StoredCheckoutAttempt).key === 'string' &&
      typeof (raw as StoredCheckoutAttempt).orderId === 'string' &&
      (raw as StoredCheckoutAttempt).orderId.length > 0
    ) {
      return raw as StoredCheckoutAttempt;
    }
  } catch {
    // Ignore corrupt local attempt state and start a fresh attempt.
  }
  return null;
}

function storeAttempt(attempt: StoredCheckoutAttempt): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(CHECKOUT_ATTEMPT_STORAGE_KEY, JSON.stringify(attempt));
  } catch {
    // Storage can be unavailable in private browsing; in-memory recovery still works.
  }
}

function clearStoredAttempt(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export default function CheckoutPage() {
  const { user, loading: authLoading, openAuthModal } = useAuth();
  const router = useRouter();
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<CheckoutPaymentMethod>('RAZORPAY');
  const [loading, setLoading] = useState(true);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [razorpayReady, setRazorpayReady] = useState(false);
  const checkoutAttemptRef = useRef<{
    key: string;
    orderId: string;
    verification?: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    };
  } | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) return;

    const fetchData = async () => {
      try {
        const fetchedCartItems = await getUserCart(user.uid);
        setCartItems(fetchedCartItems);
        const fetchedAddresses = await getUserAddresses(user.uid);
        setAddresses(fetchedAddresses);
        if (fetchedAddresses.length > 0) {
          setSelectedAddressId(fetchedAddresses[0].id);
        }
      } catch (err) {
        setError('Failed to load checkout data.');
        console.error('Error fetching checkout data:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [user, authLoading]);

  // Razorpay script load — robust dynamic loader (fixes "not loaded" on slow/mobile)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.Razorpay) {
      queueMicrotask(() => setRazorpayReady(true));
      return;
    }
    const existing = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => setRazorpayReady(true));
      existing.addEventListener('error', () =>
        setError('Failed to load Razorpay. Please check your connection and refresh.')
      );
      if (window.Razorpay) queueMicrotask(() => setRazorpayReady(true));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => setRazorpayReady(true);
    s.onerror = () =>
      setError('Failed to load Razorpay. Please check your connection and refresh.');
    document.body.appendChild(s);
  }, []);

  const handleRazorpayScriptLoad = () => {
    setRazorpayReady(true);
  };

  const subtotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const deliveryCharge = subtotal < 20000 ? 5000 : 0; // ₹200 threshold, ₹50 charge (paise)
  const total = subtotal + deliveryCharge;

  function reserveOrderId(draft: CheckoutDraft, addressId: string): { orderId: string; recovering: boolean } {
    const key = JSON.stringify({
      ...draft,
      addressId,
      items: [...draft.items].sort((a, b) =>
        `${a.productId}:${a.skuId}`.localeCompare(`${b.productId}:${b.skuId}`)
      ),
    });
    if (!checkoutAttemptRef.current || checkoutAttemptRef.current.key !== key) {
      const stored = readStoredAttempt();
      const orderId = stored?.key === key ? stored.orderId : createUuidV4();
      checkoutAttemptRef.current = { key, orderId };
      storeAttempt({ key, orderId });
      return { orderId, recovering: stored?.key === key };
    }
    storeAttempt({ key, orderId: checkoutAttemptRef.current.orderId });
    return { orderId: checkoutAttemptRef.current.orderId, recovering: true };
  }

  function clearAttempt(): void {
    checkoutAttemptRef.current = null;
    clearStoredAttempt();
  }

  async function finishVerifiedOrder(orderId: string) {
    await clearUserCart(user!.uid);
    clearAttempt();
    router.push(`/orders/${orderId}`);
  }

  async function recoverExistingAttempt(orderId: string) {
    let status: Awaited<ReturnType<typeof getCheckoutStatus>>;
    try {
      status = await getCheckoutStatus(orderId);
    } catch (error) {
      if (error instanceof CheckoutApiError && error.code === 'ORDER_NOT_FOUND') {
        clearAttempt();
        return;
      }
      throw error;
    }
    if (status.state === 'FINALIZED') {
      await finishVerifiedOrder(orderId);
      return;
    }
    if (status.state === 'PAYMENT_CAPTURED' || status.state === 'PAYMENT_AUTHORIZED') {
      throw new CheckoutApiError(
        'Your payment is still being confirmed. Please wait a moment and try again; do not pay again.',
        { status: 409, code: 'PAYMENT_VERIFICATION_PENDING', retryable: true }
      );
    }
    if (status.state === 'FAILED') {
      throw new CheckoutApiError(
        status.reason === 'UNPAID_GRACE_EXPIRED'
          ? 'This payment was not completed in time.'
          : 'This payment could not be completed.',
        { status: 409, code: 'PAYMENT_FAILED' }
      );
    }
    if (status.state === 'RECONCILIATION') {
      throw new CheckoutApiError(
        'Payment verification needs manual review. Please contact support with your order reference.',
        { status: 409, code: 'PAYMENT_RECONCILIATION' }
      );
    }
  }

  async function confirmRazorpayPayment(
    orderId: string,
    response: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }
  ) {
    let verificationError: unknown = null;
    try {
      const verified = await verifyCheckoutPayment({
        orderId,
        razorpay_order_id: response.razorpay_order_id || '',
        razorpay_payment_id: response.razorpay_payment_id || '',
        razorpay_signature: response.razorpay_signature || '',
      });
      if (verified.state === 'FINALIZED') {
        await finishVerifiedOrder(orderId);
        return;
      }
    } catch (err) {
      verificationError = err;
      if (!isRetryable(err)) throw err;
    }

    let lastState = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const status = await getCheckoutStatus(orderId);
      lastState = status.state;
      if (status.state === 'FINALIZED') {
        await finishVerifiedOrder(orderId);
        return;
      }
      if (status.state === 'FAILED') {
        throw new CheckoutApiError(
          status.reason === 'UNPAID_GRACE_EXPIRED'
            ? 'This payment was not completed in time.'
            : 'This payment could not be completed.',
          { status: 409, code: 'PAYMENT_FAILED' }
        );
      }
      if (status.state === 'RECONCILIATION') {
        throw new CheckoutApiError(
          'Payment verification needs manual review. Please contact support with your order reference.',
          { status: 409, code: 'PAYMENT_RECONCILIATION' }
        );
      }
      if (status.state === 'PAYMENT_CAPTURED' || status.state === 'PAYMENT_AUTHORIZED') {
        try {
          const retried = await verifyCheckoutPayment({
            orderId,
            razorpay_order_id: response.razorpay_order_id || '',
            razorpay_payment_id: response.razorpay_payment_id || '',
            razorpay_signature: response.razorpay_signature || '',
          });
          if (retried.state === 'FINALIZED') {
            await finishVerifiedOrder(orderId);
            return;
          }
        } catch (err) {
          if (!isRetryable(err)) throw err;
        }
      }
      await delay(Math.min(Math.max(status.retryAfterMs || 1500, 1000), 4000));
    }

    throw verificationError || new Error(
      `Payment confirmation is still pending${lastState ? ` (${lastState})` : ''}. Please check your order status again in a moment.`
    );
  }

  const handlePlaceOrder = async (method: CheckoutPaymentMethod) => {
    if (!user) {
      setError('User not authenticated.');
      return;
    }
    if (!selectedAddressId) {
      setError('Please select a shipping address.');
      return;
    }
    if (cartItems.length === 0) {
      setError('Your cart is empty.');
      return;
    }

    const selectedAddress = addresses.find((addr) => addr.id === selectedAddressId);
    if (!selectedAddress) {
      setError('Selected address not found.');
      return;
    }

    setCheckoutLoading(true);
    setError(null);

    let attemptOrderId: string | undefined;
    try {
      const draft: CheckoutDraft = {
        paymentMethod: method,
        currency: 'INR',
        items: cartItems.map((item) => ({
          productId: item.productId,
          skuId: item.selectedSkuId,
          quantity: item.quantity,
        })),
        shippingAddress: {
          name: selectedAddress.name,
          phone: selectedAddress.phone,
          street: selectedAddress.street,
          city: selectedAddress.city,
          state: selectedAddress.state,
          pincode: selectedAddress.pincode,
        },
        notes: '',
      };
      const reservation = reserveOrderId(draft, selectedAddressId);
      const orderId = reservation.orderId;
      attemptOrderId = orderId;

      if (method === 'COD') {
        const codOrder = await createCodCheckout({ orderId, draft });
        if (codOrder.state === 'COD_PENDING' || codOrder.state === 'COD_COLLECTED') {
          await clearUserCart(user.uid);
          clearAttempt();
          router.push(`/orders/${orderId}`);
          return;
        }
        throw new Error('Cash on Delivery order could not be confirmed.');
      }

      const pendingVerification = checkoutAttemptRef.current?.verification;
      if (pendingVerification) {
        try {
          await confirmRazorpayPayment(orderId, pendingVerification);
          return;
        } catch (verifyError) {
          if (isTerminalCheckoutError(verifyError)) {
            clearAttempt();
          } else if (
            verifyError instanceof CheckoutApiError &&
            checkoutAttemptRef.current?.orderId === orderId
          ) {
            checkoutAttemptRef.current.verification = undefined;
          }
          setError(errorMessage(verifyError, orderId));
          setCheckoutLoading(false);
          return;
        }
      }

      if (reservation.recovering) {
        await recoverExistingAttempt(orderId);
      }

      const RazorpayCtor = window.Razorpay;
      if (!razorpayReady || !RazorpayCtor) {
        throw new Error('Payment system is still loading. Please wait a second and try again.');
      }

      const paymentInit = (await createPaymentIntent({
        orderId,
        draft,
      })) as PaymentInitData | { state?: string; orderId?: string };

      if (
        'state' in paymentInit &&
        paymentInit.state === 'FINALIZED' &&
        paymentInit.orderId === orderId
      ) {
        await finishVerifiedOrder(orderId);
        return;
      }
      if (
        !('razorpayOrderId' in paymentInit) ||
        !paymentInit.razorpayOrderId ||
        paymentInit.orderId !== orderId
      ) {
        throw new Error('Payment initialization returned an unexpected response.');
      }

      const options = {
        key: paymentInit.keyId,
        amount: paymentInit.amount,
        currency: paymentInit.currency,
        name: 'Rameswaram Dry Fish',
        description: 'Order Payment',
        order_id: paymentInit.razorpayOrderId,
        handler: async (response: RazorpaySuccessResponse) => {
          setCheckoutLoading(true);
          setError(null);
          const verification = {
            razorpay_order_id: response.razorpay_order_id || '',
            razorpay_payment_id: response.razorpay_payment_id || '',
            razorpay_signature: response.razorpay_signature || '',
          };
          if (checkoutAttemptRef.current?.orderId === orderId) {
            checkoutAttemptRef.current.verification = verification;
          }
          try {
            await confirmRazorpayPayment(orderId, verification);
          } catch (verifyError) {
            if (isTerminalCheckoutError(verifyError)) {
              clearAttempt();
            } else if (
              verifyError instanceof CheckoutApiError &&
              checkoutAttemptRef.current?.orderId === orderId
            ) {
              checkoutAttemptRef.current.verification = undefined;
            }
            setError(errorMessage(verifyError, orderId));
            setCheckoutLoading(false);
          }
        },
        prefill: {
          name: user.displayName || '',
          email: user.email || '',
          contact: selectedAddress.phone || '',
        },
        notes: {
          address: `${selectedAddress.street}, ${selectedAddress.city}`,
        },
        theme: {
          color: '#00B4D8',
        },
        modal: {
          ondismiss: () => {
            setCheckoutLoading(false);
            setError((prev) =>
              prev || 'Payment was not completed. You can retry using the same order reference.'
            );
          },
        },
      };
      const rzp = new RazorpayCtor(options);
      rzp.on('payment.failed', (resp: RazorpayFailureResponse) => {
        setError(
          'Payment failed: ' + (resp?.error?.description || 'Unknown error') +
            ` Order reference: ${orderId}`
        );
        setCheckoutLoading(false);
      });
      rzp.open();
    } catch (err) {
      if (isTerminalCheckoutError(err)) {
        clearAttempt();
      }
      setError(errorMessage(err, attemptOrderId));
      setCheckoutLoading(false);
    }
  };

  if (authLoading || (loading && user)) {
    return (
      <div className="flex justify-center items-center h-64">
        <p>Loading checkout...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <p className="text-lg font-semibold mb-4">Please sign in to checkout</p>
        <button
          onClick={() => openAuthModal()}
          className="bg-white border border-gray-200 hover:bg-gray-50 text-[#1C1B1F] font-semibold py-3 px-8 rounded-full flex items-center gap-3"
        >
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
          </svg>
          Continue with Google
        </button>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 text-center">
        <h1 className="text-3xl font-bold font-heading text-secondary-DEFAULT mb-4">
          Your Cart is Empty
        </h1>
        <p className="text-text-light mb-6">
          Looks like you haven&apos;t added anything to your cart yet. Redirecting to shop...
        </p>
        <Link href="/shop">
          <button className="bg-primary-DEFAULT hover:bg-primary-dark text-white font-semibold py-3 px-8 rounded-full text-lg transition-colors">
            Start Shopping
          </button>
        </Link>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <Script
        id="razorpay-checkout-script"
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={handleRazorpayScriptLoad}
        onError={() =>
          setError('Failed to load Razorpay. Please check your connection and refresh.')
        }
      />
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-600 text-sm text-center">
          {error}{' '}
          {error.includes('Razorpay') && (
            <button onClick={() => window.location.reload()} className="underline ml-2">
              Refresh
            </button>
          )}
        </div>
      )}

      <h1 className="text-3xl font-bold font-heading text-secondary-DEFAULT mb-6">Checkout</h1>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Shipping Address Section */}
        <div className="lg:col-span-2 bg-white p-6 rounded-lg shadow-md mb-8">
          <h2 className="text-xl font-bold font-heading text-secondary-DEFAULT mb-4 flex items-center">
            <MapPin size={24} className="mr-2" /> Shipping Address
          </h2>
          {addresses.length === 0 ? (
            <p className="text-text-light">
              No addresses found. Please add an address in your profile.
            </p>
          ) : (
            <div className="space-y-4">
              {addresses.map((address) => (
                <label
                  key={address.id}
                  className="flex items-center p-4 border border-gray-200 rounded-lg cursor-pointer hover:bg-gray-50"
                >
                  <input
                    type="radio"
                    name="shippingAddress"
                    value={address.id}
                    checked={selectedAddressId === address.id}
                    onChange={() => setSelectedAddressId(address.id)}
                    className="mr-3 accent-primary-DEFAULT"
                  />
                  <div>
                    <p className="font-semibold text-secondary-DEFAULT">
                      {address.name}
                      {address.label ? ` (${address.label})` : ''}
                    </p>
                    <p className="text-sm text-text-DEFAULT">
                      {address.street}, {address.city}, {address.state} - {address.pincode}
                    </p>
                    <p className="text-sm text-text-DEFAULT">Phone: {address.phone}</p>
                  </div>
                </label>
              ))}
            </div>
          )}
          <Link
            href="/profile"
            className="mt-4 inline-block text-primary-DEFAULT hover:underline text-sm"
          >
            + Add New Address
          </Link>
        </div>

        {/* Payment Method & Order Summary */}
        <div className="lg:col-span-1">
          <div className="bg-white p-6 rounded-lg shadow-md mb-8">
            <h2 className="text-xl font-bold font-heading text-secondary-DEFAULT mb-4 flex items-center">
              <CreditCard size={24} className="mr-2" /> Payment Method
            </h2>
            <div className="space-y-4">
              <label
                className={`flex items-center p-4 border rounded-lg cursor-pointer hover:bg-gray-50 ${
                  paymentMethod === 'RAZORPAY' ? 'border-primary-DEFAULT' : 'border-gray-200'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="RAZORPAY"
                  checked={paymentMethod === 'RAZORPAY'}
                  onChange={() => setPaymentMethod('RAZORPAY')}
                  className="mr-3 accent-primary-DEFAULT"
                />
                <span className="text-sm font-semibold text-[#0EA5C7] mr-2">Razorpay</span>
                <span className="text-sm text-text-DEFAULT">Cards, UPI, Netbanking</span>
              </label>
              <label
                className={`flex items-center p-4 border rounded-lg cursor-pointer hover:bg-gray-50 ${
                  paymentMethod === 'COD' ? 'border-primary-DEFAULT' : 'border-gray-200'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="COD"
                  checked={paymentMethod === 'COD'}
                  onChange={() => setPaymentMethod('COD')}
                  className="mr-3 accent-primary-DEFAULT"
                />
                <span className="text-sm font-semibold text-secondary-DEFAULT mr-2">
                  Cash on Delivery
                </span>
                <span className="text-sm text-text-DEFAULT">Pay when your order arrives</span>
              </label>
            </div>
          </div>

          <div className="bg-background-light p-6 rounded-lg shadow-md h-fit">
            <h2 className="text-xl font-bold font-heading text-secondary-DEFAULT mb-4">
              Order Summary
            </h2>
            <div className="space-y-2 mb-6">
              <div className="flex justify-between text-text-DEFAULT">
                <span>Subtotal ({cartItems.length} items)</span>
                <span>{formatPaise(subtotal)}</span>
              </div>
              <div className="flex justify-between text-text-DEFAULT">
                <span>Delivery Charges</span>
                <span>{formatPaise(deliveryCharge)}</span>
              </div>
              <p className="text-xs text-text-light">
                Final amount and delivery charges are confirmed securely by the server.
              </p>
              <div className="flex justify-between items-center pt-4 border-t border-gray-200 text-xl font-bold text-secondary-DEFAULT">
                <span>Total</span>
                <span>{formatPaise(total)}</span>
              </div>
            </div>
            <button
              onClick={() => handlePlaceOrder(paymentMethod)}
              disabled={
                checkoutLoading ||
                cartItems.length === 0 ||
                !selectedAddressId ||
                (paymentMethod === 'RAZORPAY' && !razorpayReady)
              }
              className="bg-[#F97316] hover:bg-[#E65100] disabled:bg-gray-300 disabled:text-gray-500 text-white font-semibold py-3 px-6 rounded-full w-full transition-colors flex items-center justify-center disabled:cursor-not-allowed"
            >
              {checkoutLoading || (paymentMethod === 'RAZORPAY' && !razorpayReady) ? (
                <Loader2 size={20} className="animate-spin mr-2" />
              ) : (
                <ShieldCheck size={20} className="mr-2" />
              )}
              {checkoutLoading
                ? 'Processing...'
                : paymentMethod === 'RAZORPAY' && !razorpayReady
                  ? 'Loading payment...'
                  : paymentMethod === 'COD'
                    ? 'Place COD Order'
                    : 'Place Order & Pay'}
            </button>
            {error && <p className="text-red-500 text-sm text-center mt-3">{error}</p>}
            <p className="text-center text-text-light text-sm mt-3 flex items-center justify-center">
              <ShieldCheck size={16} className="mr-2 text-green-500" />
              Secure Payment
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
