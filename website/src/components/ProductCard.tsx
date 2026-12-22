'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Product, resolveImagePath } from '@/lib/firestore';

export default function ProductCard({ product }: { product: Product }) {
  const firstSku = product.skus?.[0];
  const price = firstSku ? firstSku.price / 100 : 0;
  const weight = firstSku?.weight ?? '250g';
  const [imgError, setImgError] = useState(false);

  return (
    <Link
      href={`/shop/${product.slug}`}
      className="block bg-white rounded-[14px] shadow-sm overflow-hidden border border-gray-100 hover:shadow-md transition-shadow"
    >
      <div className="relative w-full aspect-[1.15] sm:aspect-[1.08] md:aspect-[1.05] bg-[#fdfaf5] overflow-hidden flex items-center justify-center p-2 sm:p-2.5">
        {product.images && product.images[0] && !imgError ? (
          <Image
            src={resolveImagePath(product.images[0])}
            alt={product.name}
            fill
            sizes="(max-width: 768px) 50vw, 400px"
            className="object-contain"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400 text-sm bg-[#EAF6FB]">No Image</div>
        )}
      </div>
      <div className="p-2.5 sm:p-3 md:p-[17px]">
        {product.nameTamil && (
          <h3 className="text-[13px] sm:text-[14px] md:text-[20px] font-bold leading-tight text-[#1C1B1F] line-clamp-2 min-h-[36px] sm:min-h-[38px] md:min-h-[52px]">{product.nameTamil}</h3>
        )}
        {!product.nameTamil && (
          <h3 className="text-[13px] sm:text-[14px] md:text-[20px] font-bold leading-tight text-[#1C1B1F] line-clamp-2 min-h-[36px] sm:min-h-[38px] md:min-h-[52px]">{product.name}</h3>
        )}
        <p className="text-[11px] sm:text-[12px] md:text-[16px] text-[#1C1B1F] mt-1 sm:mt-1 md:mt-2 line-clamp-2 leading-[1.4] min-h-[32px] sm:min-h-[34px] md:min-h-[44px]">{product.name} - 100% Natural, Sun-dried</p>
        <div className="flex items-center justify-between mt-2 sm:mt-2 md:mt-3">
          <span className="text-[15px] sm:text-[16px] md:text-[22px] font-bold text-[#1A237E]">₹{price.toFixed(0)}</span>
          <span className="text-[11px] sm:text-[12px] md:text-[16px] text-gray-600">{weight}</span>
        </div>
        <span className="mt-2 sm:mt-3 md:mt-4 block w-full bg-[#0EA5C7] hover:bg-[#0B8CA8] text-white text-[13px] sm:text-[13px] md:text-[17px] font-bold h-[36px] sm:h-[38px] md:h-[48px] flex items-center justify-center rounded-lg sm:rounded-[8px] md:rounded-xl text-center">
          Shop Now
        </span>
      </div>
    </Link>
  );
}
