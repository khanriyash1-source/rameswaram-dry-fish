// src/app/cart/page.tsx
'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight, Minus, Plus, ShoppingCart, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/FirebaseAuthProvider';
import { getUserCart, CartItem, removableCartItem, upsertCartItem } from '@/lib/firestore';
import { isTemporaryTestVariantFreeDelivery } from '@/lib/temporary-pricing';

const FREE_DELIVERY_MIN = 20000;
const DELIVERY_CHARGE = 5000;
const rupee = (paise: number) => `₹${(paise / 100).toFixed(0)}`;

export default function CartPage() {
  const { user, loading: authLoading, openAuthModal } = useAuth();
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    getUserCart(user.uid)
      .then((items) => {
        if (!cancelled) setCartItems(items);
      })
      .catch((err) => console.error('getUserCart error', err))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  const subtotal = cartItems.reduce((s, i) => s + i.price * i.quantity, 0);
  const isFreeDelivery =
    subtotal >= FREE_DELIVERY_MIN || isTemporaryTestVariantFreeDelivery(cartItems);
  const deliveryCharge = isFreeDelivery ? 0 : DELIVERY_CHARGE;
  const total = subtotal + deliveryCharge;

  const updateQuantity = async (item: CartItem, quantity: number) => {
    if (!user) return;
    const q = Math.max(1, Math.min(item.maxQuantity || 99, quantity));
    await upsertCartItem(user.uid, { ...item, quantity: q });
    setCartItems((c) => c.map((i) => (i.id === item.id ? { ...i, quantity: q } : i)));
  };

  const removeItem = async (item: CartItem) => {
    if (!user) return;
    await removableCartItem(user.uid, item.id);
    setCartItems((c) => c.filter((i) => i.id !== item.id));
  };

  if (authLoading || (user && loading)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <ShoppingCart size={40} className="text-[#0EA5C7] animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-6 gap-4">
        <div className="h-20 w-20 rounded-full bg-[#EAF6FB] flex items-center justify-center">
          <ShoppingCart size={36} className="text-[#0EA5C7]" />
        </div>
        <h1 className="text-xl font-bold">Sign in to view your cart</h1>
        <p className="text-gray-500">Please sign in to see your cart items and checkout.</p>
        <button onClick={() => openAuthModal()} className="bg-[#F97316] text-white font-semibold px-8 py-3 rounded-xl flex items-center gap-2">
          <svg width="18" height="18" viewBox="0 0 24 24">
            <path fill="white" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="white" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          </svg>
          Sign in with Google
        </button>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-6 gap-4">
        <div className="h-20 w-20 rounded-full bg-[#EAF6FB] flex items-center justify-center">
          <ShoppingCart size={36} className="text-[#0EA5C7]" />
        </div>
        <h1 className="text-xl font-bold">Your cart is empty</h1>
        <p className="text-gray-500">Add some fresh dry fish to get started!</p>
        <Link href="/shop" className="bg-[#F97316] text-white font-semibold px-8 py-3 rounded-xl">
          Browse Products
        </Link>
      </div>
    );
  }

  return (
    <div className="bg-[#F5F5F5] min-h-screen pb-8">
      {/* Breadcrumb */}
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6 py-3 flex items-center gap-2 text-[13px]">
        <Link href="/" className="text-gray-500 hover:text-gray-700">Home</Link>
        <ChevronRight size={14} className="text-gray-400" />
        <Link href="/shop" className="text-gray-500 hover:text-gray-700">Shop</Link>
        <ChevronRight size={14} className="text-gray-400" />
        <span className="font-medium text-[#1C1B1F]">Shopping Cart</span>
      </div>

      <div className="max-w-[1280px] mx-auto px-4 lg:px-6 flex flex-col lg:flex-row gap-6">
        {/* LEFT — Cart table */}
        <div className="flex-1 min-w-0">
          <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
            <div className="p-4 lg:p-6 border-b">
              <h1 className="text-[18px] font-bold">Shopping Cart ({cartItems.reduce((n, i) => n + i.quantity, 0)} Items)</h1>
            </div>

            {/* Table header — desktop only */}
            <div className="hidden lg:grid grid-cols-[80px_1fr_140px_100px] gap-4 px-6 py-3 bg-gray-50 text-[12px] font-semibold text-gray-600 border-b">
              <span>Product</span>
              <span>Product</span>
              <span className="text-center">Quantity</span>
              <span className="text-right">Total</span>
            </div>

            {cartItems.map((item) => {
              const lineTotal = item.price * item.quantity;
              return (
                <div key={item.id} className="grid grid-cols-[80px_1fr] lg:grid-cols-[80px_1fr_140px_100px] gap-3 lg:gap-4 p-4 border-b last:border-0 items-center">
                  <Link href={`/shop/${item.productSlug}`} className="block">
                    <div className="h-[80px] w-[80px] rounded-lg overflow-hidden bg-[#faf7f2]">
                      {item.productImage ? (
                        <Image src={item.productImage} alt={item.productName} width={80} height={80} className="w-full h-full object-cover" />
                      ) : null}
                    </div>
                  </Link>

                  <div className="min-w-0">
                    <Link href={`/shop/${item.productSlug}`}>
                      <p className="text-[13px] font-semibold leading-tight line-clamp-2">{item.productName}</p>
                    </Link>
                    <p className="text-[11px] text-gray-500 mt-0.5">{item.weight}</p>
                    <p className="text-[14px] font-bold text-[#1A237E] mt-1">₹{(item.price / 100).toFixed(0)}</p>
                    <button onClick={() => removeItem(item)} className="lg:hidden text-[12px] text-[#1A237E] mt-1 border border-gray-200 rounded-lg px-3 py-1">Remove</button>
                  </div>

                  <div className="flex lg:justify-center items-center gap-1 col-span-2 lg:col-span-1">
                    <div className="flex items-center border rounded-lg">
                      <button onClick={() => updateQuantity(item, item.quantity - 1)} disabled={item.quantity <= 1} className="h-8 w-8 flex items-center justify-center disabled:text-gray-300">
                        <Minus size={14} />
                      </button>
                      <span className="px-3 text-[14px] font-semibold w-8 text-center">{item.quantity}</span>
                      <button onClick={() => updateQuantity(item, item.quantity + 1)} className="h-8 w-8 flex items-center justify-center">
                        <Plus size={14} />
                      </button>
                    </div>
                    <span className="lg:hidden ml-auto font-bold text-[#1A237E]">{rupee(lineTotal)}</span>
                  </div>

                  <div className="hidden lg:flex flex-col items-end gap-2">
                    <span className="font-bold text-[14px]">{rupee(lineTotal)}</span>
                    <button onClick={() => removeItem(item)} className="text-[12px] text-[#1A237E] border border-gray-200 rounded-lg px-3 py-1 hover:bg-gray-50">Remove</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT — Order Summary */}
        <div className="w-full lg:w-[360px] shrink-0">
          <div className="bg-[#EAF6FB] rounded-xl p-6 border border-[#D0E8F2]">
            <h2 className="font-bold text-[16px]">Order Summary</h2>
            <div className="mt-4 space-y-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-gray-700">Subtotal</span>
                <span className="font-semibold">{rupee(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-700">Delivery Charges</span>
                <span className="font-semibold">{isFreeDelivery ? '₹0' : rupee(deliveryCharge)}</span>
              </div>
              {!isFreeDelivery && <p className="text-[11px] text-gray-500">* Stove delivery charges</p>}

              <div className="flex justify-between items-center pt-3 border-t border-gray-200">
                <span className="font-bold text-[16px]">Total:</span>
                <span className="font-black text-[18px]">{rupee(total)}</span>
              </div>
              <Link href="/checkout" className="block mt-4">
                <button className="w-full h-11 rounded-xl bg-[#F97316] hover:bg-[#E65100] text-white font-semibold">Proceed to Checkout</button>
              </Link>
              <p className="flex items-center justify-center gap-2 text-[12px] text-gray-600 mt-2">
                <ShieldCheck size={14} /> Secure Payment
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
