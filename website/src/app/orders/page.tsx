'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/FirebaseAuthProvider';
import { getUserOrders, Order } from '@/lib/firestore';
import { PackageSearch, User, ChevronRight, Clock } from 'lucide-react';
import { formatPaise } from '@/lib/money';

const statusColors: Record<string, string> = {
  PENDING: 'bg-yellow-100 text-yellow-800',
  CONFIRMED: 'bg-blue-100 text-blue-800',
  PROCESSING: 'bg-indigo-100 text-indigo-800',
  SHIPPED: 'bg-purple-100 text-purple-800',
  DELIVERED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-red-100 text-red-800',
  RETURNED: 'bg-gray-100 text-gray-800',
};

export default function OrdersPage() {
  const { user, loading: authLoading, openAuthModal } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    const fetchOrders = async () => {
      try {
        const data = await getUserOrders(user.uid);
        if (!cancelled) {
          setOrders(data.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        }
      } catch (err) {
        console.error('Failed to load orders:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchOrders();
    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  if (authLoading || (loading && user)) {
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
        <p className="text-text-light mb-6">Please sign in with Google to view your orders.</p>
        <button
          onClick={() => openAuthModal()}
          className="bg-white border border-gray-200 hover:bg-gray-50 text-[#1C1B1F] font-semibold py-3 px-8 rounded-full flex items-center gap-3"
        >
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
          </svg>
          Continue with Google
        </button>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 max-w-4xl">
      <h1 className="text-3xl font-bold font-heading text-secondary-DEFAULT mb-8">My Orders</h1>

      {orders.length === 0 && (
        <div className="text-center py-16">
          <PackageSearch size={64} className="mx-auto text-text-light mb-4" />
          <h2 className="text-xl font-semibold text-secondary-DEFAULT mb-2">No orders yet</h2>
          <p className="text-text-light mb-6">Start shopping to see your orders here.</p>
          <Link
            href="/shop"
            className="bg-primary-DEFAULT hover:bg-primary-dark text-white font-semibold py-3 px-8 rounded-full transition-colors inline-block"
          >
            Browse Products
          </Link>
        </div>
      )}

      <div className="space-y-4">
        {orders.map((order) => (
          <Link
            key={order.id}
            href={`/orders/${order.id}`}
            className="block bg-white rounded-lg shadow-md hover:shadow-lg transition-shadow p-6"
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm text-text-light">
                <Clock size={14} className="inline mr-1" />
                {new Date(order.createdAt).toLocaleDateString('en-IN', {
                  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })}
              </span>
              <span className={`text-xs font-semibold px-3 py-1 rounded-full ${statusColors[order.status] || 'bg-gray-100 text-gray-800'}`}>
                {order.status}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex-1">
                <p className="text-sm text-text-DEFAULT">
                  {order.items.length} item{order.items.length !== 1 ? 's' : ''}
                  {order.items[0] && ` — ${order.items[0].productName}`}
                </p>
                <p className="text-lg font-bold text-primary-DEFAULT mt-1">{formatPaise(order.total)}</p>
                <p className="text-xs text-text-light mt-1">
                  {order.paymentMethod === 'COD' ? 'Cash on Delivery' : 'Razorpay'}
                  {order.paymentStatus ? ` · ${order.paymentStatus === 'PAID' ? 'Paid' : order.paymentStatus === 'PENDING' ? 'Payment pending' : order.paymentStatus}` : ''}
                </p>
              </div>
              <ChevronRight size={20} className="text-text-light" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
