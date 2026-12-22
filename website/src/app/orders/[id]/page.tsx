'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import { useAuth } from '@/components/FirebaseAuthProvider';
import { getOrder, Order } from '@/lib/firestore';
import { PackageSearch, User, MapPin, CreditCard, ArrowLeft } from 'lucide-react';
import { formatPaise } from '@/lib/money';

const statusColors: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  CONFIRMED: 'bg-blue-100 text-blue-800 border-blue-300',
  PROCESSING: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  SHIPPED: 'bg-purple-100 text-purple-800 border-purple-300',
  DELIVERED: 'bg-green-100 text-green-800 border-green-300',
  CANCELLED: 'bg-red-100 text-red-800 border-red-300',
  RETURNED: 'bg-gray-100 text-gray-800 border-gray-300',
};

const statusSteps = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED'];

export default function OrderDetailPage() {
  const params = useParams();
  const { user, loading: authLoading } = useAuth();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading || !user || !params.id) return;
    let cancelled = false;
    const fetchOrder = async () => {
      try {
        const data = await getOrder(user.uid, params.id as string);
        if (!cancelled) setOrder(data);
      } catch (err) {
        console.error('Failed to load order:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchOrder();
    return () => {
      cancelled = true;
    };
  }, [user, authLoading, params.id]);

  if (authLoading || (loading && user && params.id)) {
    return (
      <div className="flex justify-center py-16">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary-DEFAULT" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <User size={64} className="text-text-light mb-4" />
        <h1 className="text-2xl font-bold text-secondary-DEFAULT mb-2">Sign In Required</h1>
        <Link href="/" className="bg-primary-DEFAULT hover:bg-primary-dark text-white font-semibold py-3 px-8 rounded-full transition-colors">
          Go Home
        </Link>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="text-center py-24">
        <PackageSearch size={64} className="mx-auto text-text-light mb-4" />
        <h1 className="text-2xl font-bold text-secondary-DEFAULT mb-2">Order Not Found</h1>
        <Link href="/orders" className="text-primary-DEFAULT hover:text-primary-dark transition-colors">
          &larr; Back to Orders
        </Link>
      </div>
    );
  }

  const currentStep = statusSteps.indexOf(order.status);

  return (
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 max-w-4xl">
      <Link href="/orders" className="flex items-center space-x-1 text-primary-DEFAULT hover:text-primary-dark transition-colors mb-6">
        <ArrowLeft size={18} /><span>Back to Orders</span>
      </Link>

      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl font-bold font-heading text-secondary-DEFAULT">Order Details</h1>
        <span className={`text-sm font-semibold px-4 py-1.5 rounded-full border ${statusColors[order.status] || 'bg-gray-100 text-gray-800'}`}>
          {order.status}
        </span>
      </div>

      <div className="mb-8">
        <div className="flex items-center justify-between">
          {statusSteps.map((step, i) => (
            <div key={step} className="flex flex-col items-center flex-1">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 ${
                  i <= currentStep
                    ? 'bg-primary-DEFAULT border-primary-DEFAULT text-white'
                    : 'bg-white border-gray-300 text-gray-400'
                }`}
              >
                {i + 1}
              </div>
              <span className={`text-xs mt-1 ${i <= currentStep ? 'text-primary-DEFAULT font-semibold' : 'text-gray-400'}`}>
                {step.charAt(0) + step.slice(1).toLowerCase()}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-md p-6 mb-6">
        <h2 className="text-xl font-semibold text-secondary-DEFAULT mb-4 flex items-center space-x-2">
          <PackageSearch size={20} /><span>Items</span>
        </h2>
        <div className="divide-y divide-gray-100">
          {order.items.map((item, idx) => (
            <div key={idx} className="flex items-center py-3">
              <Image
                src={item.productImage}
                alt={item.productName}
                width={64}
                height={64}
                className="rounded-lg mr-4 object-cover"
              />
              <div className="flex-1">
                <Link href={`/shop/${item.productId}`} className="font-semibold text-secondary-DEFAULT hover:text-primary-DEFAULT transition-colors">
                  {item.productName}
                </Link>
                <p className="text-sm text-text-light">{item.weight} × {item.quantity}</p>
              </div>
              <span className="font-semibold text-text-DEFAULT">{formatPaise(item.price * item.quantity)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
        <div className="bg-white rounded-lg shadow-md p-6">
          <h2 className="text-xl font-semibold text-secondary-DEFAULT mb-3 flex items-center space-x-2">
            <MapPin size={20} /><span>Shipping Address</span>
          </h2>
          <p className="font-semibold text-text-DEFAULT">{order.shippingAddress.name}</p>
          <p className="text-sm text-text-light">{order.shippingAddress.street}</p>
          <p className="text-sm text-text-light">{order.shippingAddress.city}, {order.shippingAddress.state} - {order.shippingAddress.pincode}</p>
          <p className="text-sm text-text-light">{order.shippingAddress.phone}</p>
        </div>

        <div className="bg-white rounded-lg shadow-md p-6">
          <h2 className="text-xl font-semibold text-secondary-DEFAULT mb-3 flex items-center space-x-2">
            <CreditCard size={20} /><span>Payment</span>
          </h2>
          <p className="text-sm text-text-light">Method: <span className="font-semibold text-text-DEFAULT">{order.paymentMethod === 'COD' ? 'Cash on Delivery' : 'Razorpay'}</span></p>
          <p className="text-sm text-text-light mt-1">
            Payment: <span className={`font-semibold ${order.paymentStatus === 'PAID' ? 'text-green-600' : order.paymentStatus === 'FAILED' ? 'text-red-600' : 'text-yellow-600'}`}>{order.paymentStatus === 'PAID' ? 'Paid' : order.paymentStatus === 'PENDING' ? (order.paymentMethod === 'COD' ? 'Pay on delivery' : 'Pending') : order.paymentStatus || 'Pending'}</span>
          </p>
          {order.paymentMethod === 'COD' && order.cod && (
            <p className="text-sm text-text-light mt-1">
              COD collection: <span className="font-semibold text-text-DEFAULT">{order.cod.status === 'COLLECTED' ? 'Collected' : 'Pending'}</span>
            </p>
          )}
          {order.paymentId && <p className="text-xs text-text-light mt-1 break-all">Payment ref: {order.paymentId}</p>}
          <hr className="my-3" />
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span>Subtotal</span><span>{formatPaise(order.subtotal)}</span></div>
            <div className="flex justify-between"><span>Delivery</span><span>{formatPaise(order.deliveryCharge)}</span></div>
            {order.discount > 0 && <div className="flex justify-between text-green-600"><span>Discount</span><span>-{formatPaise(order.discount)}</span></div>}
            <hr />
            <div className="flex justify-between font-bold text-lg"><span>Total</span><span className="text-primary-DEFAULT">{formatPaise(order.total)}</span></div>
          </div>
        </div>
      </div>

      {order.notes && (
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <h2 className="text-lg font-semibold text-secondary-DEFAULT mb-2">Notes</h2>
          <p className="text-text-light">{order.notes}</p>
        </div>
      )}
    </div>
  );
}
