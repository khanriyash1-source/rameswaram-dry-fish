'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, MapPin } from 'lucide-react';
import { getProducts, Product } from '@/lib/firestore';
import ProductCard from '@/components/ProductCard';

export default function ShopPage() {
  return (
    <Suspense
      fallback={
        <div className="bg-[#F5F5F5] min-h-screen flex items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-teal" />
        </div>
      }
    >
      <ShopContent />
    </Suspense>
  );
}

function ShopContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const selectedPrice = searchParams.get('price') ?? '';
  const selectedWeight = searchParams.get('weight') ?? '';
  const searchQuery = searchParams.get('search') ?? '';

  const updateUrl = (nextWeight: string, nextPrice: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextWeight) params.set('weight', nextWeight);
    else params.delete('weight');
    if (nextPrice) params.set('price', nextPrice);
    else params.delete('price');
    const qs = params.toString();
    router.replace(`/shop${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  const handleSelectWeight = (w: string) => {
    updateUrl(selectedWeight === w ? '' : w, selectedPrice);
  };

  const handleSelectPrice = (v: string) => {
    updateUrl(selectedWeight, selectedPrice === v ? '' : v);
  };

  useEffect(() => {
    getProducts()
      .then(setProducts)
      .catch((err) => console.error('Error fetching products:', err))
      .finally(() => setLoading(false));
  }, []);

  const filtered = (() => {
    const sorted = [...products].sort((a, b) => {
      const na = Number(a.id);
      const nb = Number(b.id);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a.id.localeCompare(b.id);
    });
    const norm = (s: string) => s.trim().toLowerCase();
    const wantedWeight = norm(selectedWeight);
    return sorted.filter((p) => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!p.name.toLowerCase().includes(q) && !(p.nameTamil ?? '').toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) return false;
      }
      if (wantedWeight) {
        const hasWeight = p.skus?.some((s) => norm(s.weight) === wantedWeight);
        if (!hasWeight) return false;
      }
      if (selectedPrice) {
        const inRange = p.skus?.some((s) => {
          const r = (s.price || 0) / 100;
          if (selectedPrice === '50-500') return r >= 50 && r <= 500;
          if (selectedPrice === '500-1000') return r >= 500 && r <= 1000;
          if (selectedPrice === '1000+') return r >= 1000;
          return false;
        });
        if (!inRange) return false;
      }
      return true;
    });
  })();

  if (loading) {
    return (
      <div className="bg-[#F5F5F5] min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-teal" />
      </div>
    );
  }

  return (
    <div className="bg-[#F5F5F5] min-h-screen">
      {/* Breadcrumb — mobile frozen, desktop restored */}
      <div className="w-[95vw] sm:w-[92vw] md:w-[92vw] max-w-[1810px] mx-auto h-[32px] md:h-[42px] flex items-center gap-2 md:gap-3 text-[13px] md:text-[14px] px-0 md:px-2">
        <Link href="/" className="text-gray-500 hover:text-gray-700">Home</Link>
        <ChevronRight size={14} className="md:w-[18px] md:h-[18px] text-gray-400" />
        <span className="font-medium text-[#1C1B1F]">Shop</span>
      </div>

      {/* Deliver to bar — mobile frozen, desktop restored */}
      <div className="bg-[#0EA5C7] text-white">
        <div className="w-[95vw] sm:w-[92vw] md:w-[92vw] max-w-[1810px] mx-auto h-[36px] md:h-[44px] flex items-center gap-2 md:gap-3 px-0 md:px-2">
          <MapPin size={14} className="md:w-[18px] md:h-[18px] text-white" />
          <span className="text-[12px] md:text-[15px]">Deliver to <span className="font-bold">Tamilnadu</span></span>
        </div>
      </div>

      <div className="w-[95vw] sm:w-[92vw] md:w-[92vw] max-w-[1810px] mx-auto pt-3 md:pt-4 pb-6 md:pb-10 px-0 md:px-2 flex flex-col md:flex-row gap-3 md:gap-7">
        {/* Filters — hidden on mobile (<768), visible on desktop (≥768) */}
        <aside className="hidden md:block w-[240px] shrink-0 space-y-7">
          <div className="bg-white rounded-xl overflow-hidden shadow-sm border border-gray-100">
            <div className="bg-[#0EA5C7] text-white px-6 h-[50px] flex items-center font-bold text-[16px]">Price</div>
            <div className="p-[18px] space-y-2">
              {[
                { label: '₹50 - ₹500', value: '50-500' },
                { label: '₹500 - ₹1000', value: '500-1000' },
                { label: '₹1000+', value: '1000+' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => handleSelectPrice(opt.value)}
                  className={`block w-full text-left px-4 py-2.5 rounded text-[16px] ${selectedPrice === opt.value ? 'bg-[#EAF6FB] text-[#0EA5C7] font-semibold' : 'text-[#1C1B1F] font-medium hover:bg-gray-50'}`}
                >
                  {opt.label}
                </button>
              ))}
              {selectedPrice && (
                <button onClick={() => handleSelectPrice(selectedPrice)} className="text-[13px] text-[#0EA5C7] mt-1 px-4">Clear</button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl overflow-hidden shadow-sm border border-gray-100">
            <div className="bg-[#0EA5C7] text-white px-6 h-[50px] flex items-center font-bold text-[16px]">Weight</div>
            <div className="p-[18px] space-y-2">
              {['100g', '250g', '500g', '1kg'].map((w) => (
                <button
                  key={w}
                  onClick={() => handleSelectWeight(w)}
                  className={`block w-full text-left px-4 py-2.5 rounded text-[16px] ${selectedWeight === w ? 'bg-[#EAF6FB] text-[#0EA5C7] font-semibold' : 'text-[#1C1B1F] font-medium hover:bg-gray-50'}`}
                >
                  {w}
                </button>
              ))}
              {selectedWeight && (
                <button onClick={() => handleSelectWeight(selectedWeight)} className="text-[13px] text-[#0EA5C7] mt-1 px-4">Clear</button>
              )}
            </div>
          </div>
        </aside>

        {/* Grid — mobile 2-col full-width, desktop 4-col with sidebar */}
        <main className="w-full flex-1 min-w-0">
          {searchQuery && (
            <p className="text-[13px] text-gray-600 mb-3">Showing results for &quot;{searchQuery}&quot; — {filtered.length} products</p>
          )}
          {filtered.length === 0 ? (
            <div className="bg-white rounded-xl p-12 text-center text-gray-500">No products found.</div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-7">
              {filtered.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
