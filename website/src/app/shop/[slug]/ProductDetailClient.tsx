'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useEffect } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Star,
  Sun,
  Zap,
  BadgeCheck,
} from 'lucide-react';
import { useAuth } from '@/components/FirebaseAuthProvider';
import {
  upsertCartItem,
  CartItem,
  Product,
  SKU,
  resolveImagePath,
} from '@/lib/firestore';

const rupee = (paise: number) => `₹${(paise / 100).toFixed(0)}`;

interface Props {
  initialProduct: Product;
  related: Product[];
}

export default function ProductDetailClient({ initialProduct, related: initialRelated }: Props) {
  const { user, openAuthModal } = useAuth();
  const router = useRouter();
  const product = initialProduct;
  const related = initialRelated;
  const [selectedSkuId, setSelectedSkuId] = useState<string | null>(product.skus[0]?.id ?? null);
  const [quantity, setQuantity] = useState(1);
  const [heroIndex, setHeroIndex] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [wishlist, setWishlist] = useState<Record<string, boolean>>({});
  const [descExpanded, setDescExpanded] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const selectedSku = useMemo<SKU | null>(() => {
    if (!product) return null;
    return product.skus.find((s) => s.id === selectedSkuId) ?? product.skus[0] ?? null;
  }, [product, selectedSkuId]);

  if (!product || !selectedSku) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-4 text-center px-6">
        <ArrowLeft size={48} className="text-[#F97316]" />
        <p className="text-[#1C1B1F] text-lg">Product not found.</p>
        <Link href="/shop" className="bg-[#F97316] text-white font-semibold px-6 py-3 rounded-xl">
          Browse Products
        </Link>
      </div>
    );
  }

  const images = product.images.length > 0 ? product.images : [];
  const hasDiscount = selectedSku.mrp > selectedSku.price;

  const ensureAuth = (onSuccess?: () => void): boolean => {
    if (!user) {
      openAuthModal(onSuccess);
      return false;
    }
    return true;
  };

  const buildCartItem = (): CartItem => {
    return {
      id: `${product.id}_${selectedSku.id}`,
      productId: product.id,
      productName: product.name,
      productImage: images[heroIndex] ?? images[0] ?? '',
      selectedSkuId: selectedSku.id,
      weight: selectedSku.weight,
      price: selectedSku.price,
      mrp: selectedSku.mrp,
      quantity,
      maxQuantity: selectedSku.stock,
      productSlug: product.slug,
    };
  };

  const handleAddToCart = async () => {
    if (!ensureAuth(() => handleAddToCart())) return;
    try {
      await upsertCartItem(user!.uid, buildCartItem());
      setToast('Added to cart!');
    } catch {
      setToast('Could not add to cart.');
    }
  };

  const handleBuyNow = async () => {
    if (!ensureAuth(() => handleBuyNow())) return;
    try {
      await upsertCartItem(user!.uid, buildCartItem());
      router.push('/cart');
    } catch {
      setToast('Could not add to cart.');
    }
  };

  const titleCombined = product.nameTamil ? `${product.name} (${product.nameTamil})` : product.name;

  return (
    <div className="bg-[#F5F5F5] pb-24 lg:pb-8">
      {/* Breadcrumb */}
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6 py-3 flex items-center gap-2 text-[13px]">
        <Link href="/" className="text-gray-500 hover:text-gray-700">Home</Link>
        <ChevronRight size={14} className="text-gray-400" />
        <Link href="/shop" className="text-gray-500 hover:text-gray-700">Shop</Link>
        <ChevronRight size={14} className="text-gray-400" />
        <span className="font-medium text-[#1C1B1F] truncate">{product.nameTamil || product.name}</span>
      </div>

      <div className="max-w-[1280px] mx-auto px-4 lg:px-6 flex flex-col lg:flex-row gap-6 items-start">
        {/* LEFT — Image */}
        <div className="w-full lg:w-[420px] shrink-0">
          <div className="bg-white rounded-xl overflow-hidden border border-gray-100">
            <div className="relative aspect-square bg-[#faf7f2]">
              {images.length > 0 ? (
                <Image src={resolveImagePath(images[heroIndex])} alt={product.name} fill priority sizes="(max-width:1024px) 100vw, 420px" className="object-cover" />
              ) : (
                <div className="h-full w-full flex items-center justify-center text-gray-400">No Image</div>
              )}
            </div>
            {images.length > 1 && (
              <div className="flex gap-2 p-3">
                {images.slice(0, 3).map((img, i) => (
                  <button
                    key={i}
                    onClick={() => setHeroIndex(i)}
                    className={`relative w-20 h-20 rounded-lg overflow-hidden border-2 ${heroIndex === i ? 'border-[#0EA5C7]' : 'border-gray-200'}`}
                  >
                    <Image src={resolveImagePath(img)} alt="" fill className="object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* CENTER — Details */}
        <div className="flex-1 min-w-0">
          <h1 className="text-[18px] lg:text-[20px] font-bold text-[#1C1B1F] leading-tight">{titleCombined}</h1>

          <div className="flex items-center gap-2 mt-2">
            <div className="flex">
              {Array.from({ length: 5 }).map((_, i) => (
                <Star key={i} size={14} className="text-[#FFB400]" fill="#FFB400" />
              ))}
            </div>
            <span className="text-[13px] text-gray-600">4.8 (120 reviews)</span>
          </div>

          <div className="flex items-baseline gap-3 mt-3">
            <span className="text-[24px] font-bold text-[#1A237E]">{rupee(selectedSku.price)}</span>
            {hasDiscount && <span className="text-[14px] text-gray-500 line-through">MRP {rupee(selectedSku.mrp)}</span>}
          </div>

          <div className="mt-5">
            <p className="text-[13px] font-semibold text-[#1C1B1F]">Size</p>
            <div className="flex flex-wrap gap-2 mt-2">
              {product.skus.map((sku) => {
                const isSelected = sku.id === selectedSku.id;
                return (
                  <button
                    key={sku.id}
                    onClick={() => setSelectedSkuId(sku.id)}
                    className={`px-4 py-1.5 rounded-full border text-[13px] ${isSelected ? 'border-[#0EA5C7] bg-[#EAF6FB] text-[#0EA5C7] font-semibold' : 'border-gray-200 bg-white text-gray-700'}`}
                  >
                    {sku.weight} ({rupee(sku.price)})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5">
            <p className="text-[13px] font-semibold text-[#1C1B1F]">Quantity</p>
            <div className="inline-flex items-center border border-gray-200 rounded-lg mt-2">
              <button onClick={() => setQuantity((q) => Math.max(1, q - 1))} className="h-8 w-8 flex items-center justify-center text-gray-600 hover:bg-gray-50 rounded-l-lg">
                <Minus size={14} />
              </button>
              <span className="px-4 text-[14px] font-semibold w-10 text-center border-x border-gray-200 h-8 flex items-center justify-center">{quantity}</span>
              <button onClick={() => setQuantity((q) => Math.min(selectedSku.stock || 99, q + 1))} className="h-8 w-8 flex items-center justify-center text-gray-600 hover:bg-gray-50 rounded-r-lg">
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 mt-5">
            <button onClick={handleAddToCart} className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#0EA5C7] hover:bg-[#0B8CA8] text-white font-semibold h-11 text-[15px]">
              <ShoppingCart size={18} /> Add to Cart
            </button>
            <button onClick={handleBuyNow} className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#F97316] hover:bg-[#E65100] text-white font-semibold h-11 text-[15px]">
              <Zap size={18} fill="white" /> Buy Now
            </button>
          </div>

          {/* Why Choose Us — MOBILE (below buttons) */}
          <div className="lg:hidden mt-6 bg-white rounded-xl border border-gray-100 p-4">
            <h3 className="font-bold text-[15px] text-[#1C1B1F]">Why Choose Us</h3>
            <div className="grid grid-cols-3 gap-3 mt-4">
              <div className="text-center">
                <div className="w-12 h-12 mx-auto flex items-center justify-center">
                  <BadgeCheck size={36} className="text-[#1A237E]" />
                </div>
                <p className="font-bold text-[11px] text-[#1A237E] mt-1">Premium Quality</p>
                <p className="text-[10px] text-gray-500 leading-tight mt-1">Hand-selected and naturally processed for the best taste.</p>
              </div>
              <div className="text-center">
                <div className="w-12 h-12 mx-auto flex items-center justify-center">
                  <Sun size={36} className="text-[#1A237E]" />
                </div>
                <p className="font-bold text-[11px] text-[#1A237E] mt-1">100% Natural</p>
                <p className="text-[10px] text-gray-500 leading-tight mt-1">Sun-dried with no artificial preservatives.</p>
              </div>
              <div className="text-center">
                <div className="w-12 h-12 mx-auto flex items-center justify-center">
                  <ShieldCheck size={36} className="text-[#1A237E]" />
                </div>
                <p className="font-bold text-[11px] text-[#1A237E] mt-1">Hygienic Packaging</p>
                <p className="text-[10px] text-gray-500 leading-tight mt-1">Sealed fresh for safe and secure delivery.</p>
              </div>
            </div>
          </div>

          {/* You might also like — MOBILE */}
          {related.length > 0 && (
            <div className="lg:hidden mt-6">
              <h3 className="font-bold text-[15px] text-[#1C1B1F]">You might also like</h3>
              <div className="grid grid-cols-2 gap-3 mt-3">
                {related.map((rp) => {
                  const sku = rp.skus[0];
                  const fav = wishlist[rp.id];
                  return (
                    <Link key={rp.id} href={`/shop/${rp.slug}`} className="bg-white rounded-xl border border-gray-100 overflow-hidden relative block">
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          setWishlist((prev) => ({ ...prev, [rp.id]: !prev[rp.id] }));
                        }}
                        className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-white shadow flex items-center justify-center"
                      >
                        <Heart size={14} className={fav ? 'text-[#F97316] fill-[#F97316]' : 'text-gray-400'} />
                      </button>
                      <div className="aspect-square bg-[#faf7f2]">
                        {rp.images[0] ? <Image src={resolveImagePath(rp.images[0])} alt={rp.name} width={300} height={300} className="w-full h-full object-cover" /> : null}
                      </div>
                      <div className="p-2">
                        <p className="text-[12px] font-medium truncate">{rp.nameTamil || rp.name}</p>
                        <p className="text-[10px] text-gray-500 truncate">{rp.name}</p>
                        {sku && <p className="text-[13px] font-bold text-[#1A237E] mt-1">{rupee(sku.price)}</p>}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Product Description — same source as Android (description / shortDesc) */}
          <div className="mt-6 bg-white rounded-xl border border-gray-100 p-4 lg:p-5">
            <h3 className="font-bold text-[14px] text-[#1C1B1F]">Product Description</h3>
            <p className={`text-[12px] text-gray-600 leading-relaxed mt-2 ${descExpanded ? '' : 'line-clamp-3'}`} style={{ whiteSpace: 'pre-line' }}>
              {product.description || product.shortDesc || `The authentic taste of Rameswaram Dry Fish ${product.name} is made from fresh catch, sun-dried naturally to lock in flavor and nutrition. A perfect choice for traditional recipes and a healthy lifestyle.`}
            </p>
            {((product.description ?? '').length > 120 || (product.shortDesc ?? '').length > 120) && (
              <button onClick={() => setDescExpanded(!descExpanded)} className="text-[#0EA5C7] text-[12px] font-medium mt-2">
                {descExpanded ? 'Show Less' : 'Read More'}
              </button>
            )}
            <div className="mt-3 space-y-2">
              {[
                '100% Natural & Sun-dried',
                'Rich in Protein & Calcium',
                'No Artificial Preservatives',
                'Hygienically Processed & Packed',
              ].map((txt) => (
                <div key={txt} className="flex items-center gap-2 text-[12px] text-gray-700">
                  <span className="w-4 h-4 rounded-full bg-[#0EA5C7] flex items-center justify-center shrink-0">
                    <Check size={10} className="text-white" strokeWidth={3} />
                  </span>
                  {txt}
                </div>
              ))}
            </div>
          </div>

        </div>

        {/* RIGHT — Why Choose Us + You might also like (desktop) */}
        <div className="hidden lg:block w-[300px] shrink-0 space-y-4">
          <div className="bg-white rounded-xl border border-gray-100 p-4">
            <h3 className="font-bold text-[14px]">Why Choose Us</h3>
            <div className="space-y-4 mt-3">
              <div className="flex gap-3">
                <BadgeCheck size={20} className="text-[#1A237E] shrink-0" />
                <div>
                  <p className="font-bold text-[12px] text-[#1A237E]">Premium Quality</p>
                  <p className="text-[11px] text-gray-500">Hand-selected and naturally processed for the best taste.</p>
                </div>
              </div>
              <div className="flex gap-3">
                <Sun size={20} className="text-[#1A237E] shrink-0" />
                <div>
                  <p className="font-bold text-[12px] text-[#1A237E]">100% Natural</p>
                  <p className="text-[11px] text-gray-500">Sun-dried with no artificial preservatives.</p>
                </div>
              </div>
              <div className="flex gap-3">
                <ShieldCheck size={20} className="text-[#1A237E] shrink-0" />
                <div>
                  <p className="font-bold text-[12px] text-[#1A237E]">Hygienic Packaging</p>
                  <p className="text-[11px] text-gray-500">Sealed fresh for safe and secure delivery.</p>
                </div>
              </div>
            </div>
          </div>
          {related.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-100 p-4">
              <h3 className="font-bold text-[14px] mb-3">You might also like</h3>
              <div className="grid grid-cols-2 gap-3">
                {related.slice(0, 4).map((rp) => {
                  const rsSku = rp.skus[0];
                  const fav = wishlist[rp.id];
                  return (
                    <div key={rp.id} className="relative">
                      <Link href={`/shop/${rp.slug}`} className="block">
                        <div className="aspect-square bg-[#faf7f2] rounded-lg overflow-hidden">
                          {rp.images[0] ? <Image src={resolveImagePath(rp.images[0])} alt={rp.name} width={120} height={120} className="w-full h-full object-cover" /> : null}
                        </div>
                        <p className="text-[11px] font-medium mt-1 truncate">{rp.nameTamil || rp.name}</p>
                        <p className="text-[10px] text-gray-500 truncate">{rp.name}</p>
                        {rsSku && <p className="text-[12px] font-bold text-[#1A237E]">{rupee(rsSku.price)}</p>}
                      </Link>
                      <button onClick={() => setWishlist((p) => ({ ...p, [rp.id]: !p[rp.id] }))} className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white shadow flex items-center justify-center">
                        <Heart size={12} className={fav ? 'text-[#F97316] fill-[#F97316]' : 'text-gray-400'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div className="fixed inset-x-0 bottom-24 flex justify-center z-50">
          <span className="bg-black/85 text-white text-[14px] px-4 py-2 rounded-full">{toast}</span>
        </div>
      )}
    </div>
  );
}
