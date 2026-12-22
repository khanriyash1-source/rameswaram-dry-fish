import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { Product, SKU } from '@/lib/firestore';
import {
  asNumber,
  asString,
  fetchAdminProductDocuments,
  isRecord,
  type UnknownRecord,
} from '@/lib/firestore-rest';
import ProductDetailClient from './ProductDetailClient';

const siteUrl = 'https://rameswaramdryfish.com';

interface Props {
  params: Promise<{ slug: string }>;
}

function resolveServerImage(filename: string | undefined): string {
  if (!filename) return '';
  const raw = filename.trim();
  if (raw.startsWith('file://') || raw.includes('10.0.2.2') || raw.includes('android_asset')) {
    const base = raw.split('/').pop()?.split('?')[0] || '';
    return base ? `/products/${base.toLowerCase().endsWith('.png') ? base.replace(/\.png$/i, '.jpg') : base}` : '';
  }
  return raw;
}

function normalizeProduct(raw: UnknownRecord): Product {
  const id = asString(raw.id) ?? '';
  const skus: SKU[] = (Array.isArray(raw.skus) ? raw.skus : [])
    .filter(isRecord)
    .map((sku, index) => {
      const price = asNumber(sku.price) ?? 0;
      return {
        id: asString(sku.id) ?? `${id || 'p'}-sku-${index}`,
        weight: asString(sku.weight) ?? '',
        weightInGrams: asNumber(sku.weightInGrams) ?? 0,
        price,
        mrp: asNumber(sku.mrp) ?? price,
        stock: asNumber(sku.stock) ?? 0,
        isAvailable: sku.isAvailable !== false,
      };
    });
  const fallbackPrice = asNumber(raw.price);
  if (skus.length === 0 && fallbackPrice && fallbackPrice > 0) {
    skus.push({
      id: `${id || 'p'}-250g`,
      weight: '250g',
      weightInGrams: 250,
      price: fallbackPrice,
      mrp: asNumber(raw.mrp) ?? fallbackPrice,
      stock: 30,
      isAvailable: true,
    });
  }
  const enabledValue = raw.isEnabled ?? raw.enabled;
  return {
    id,
    name: asString(raw.name) ?? '',
    nameTamil: asString(raw.nameTamil) ?? asString(raw.nameTa) ?? asString(raw.nameT) ?? undefined,
    slug: asString(raw.slug) ?? '',
    description: asString(raw.description),
    shortDesc: asString(raw.shortDesc),
    category: asString(raw.category) ?? '',
    images: (Array.isArray(raw.images) ? raw.images : [])
      .filter((image): image is string => typeof image === 'string')
      .map(resolveServerImage)
      .filter(Boolean),
    skus,
    tags: (Array.isArray(raw.tags) ? raw.tags : []).filter((tag): tag is string => typeof tag === 'string'),
    isFeatured: raw.isFeatured === true || raw.featured === true,
    isBestseller: raw.isBestseller === true || raw.bestseller === true,
    rating: asNumber(raw.rating) ?? 4.8,
    reviewCount: asNumber(raw.reviewCount) ?? 120,
    isEnabled: enabledValue === undefined || enabledValue === null ? true : enabledValue === true,
  };
}

async function fetchAllProducts(): Promise<Product[]> {
  const documents = await fetchAdminProductDocuments();
  return documents.map(normalizeProduct).filter((product) => product.isEnabled);
}

async function getProductBySlug(slug: string) {
  const all = await fetchAllProducts();
  return all.find((p) => p.slug === slug) || null;
}

export async function generateStaticParams() {
  try {
    const all = await fetchAllProducts();
    return all.filter((p) => p.slug).map((p) => ({ slug: p.slug }));
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) return { title: 'Product Not Found' };
  const title = product.nameTamil ? `${product.name} (${product.nameTamil}) - Rameswaram Dry Fish` : `${product.name} - Rameswaram Dry Fish`;
  const description = product.shortDesc || product.description || `${product.name} - 100% natural sun-dried fish from Rameswaram. Nethili Karuvadu, hygienic packing, Tamil Nadu delivery.`;
  const price = product.skus?.[0]?.price ? `₹${(product.skus[0].price / 100).toFixed(0)}` : '';
  const ogImage = product.images?.[0] ? product.images[0] : '/hero-desktop.jpg';
  return {
    title,
    description: description.slice(0, 160),
    keywords: [product.name, product.nameTamil, 'rameswaram dry fish', 'karuvadu', product.category, 'dry fish online'].filter(Boolean) as string[],
    alternates: { canonical: `${siteUrl}/shop/${product.slug}` },
    openGraph: {
      title: `${product.name} ${price ? `- ${price}` : ''} | Rameswaram Dry Fish`,
      description: description.slice(0, 160),
      url: `${siteUrl}/shop/${product.slug}`,
      siteName: 'Rameswaram Dry Fish',
      images: [{ url: ogImage, width: 800, height: 800, alt: product.name }],
      locale: 'en_IN',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: description.slice(0, 160),
      images: [ogImage],
    },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const all = await fetchAllProducts();
  const product = all.find((p) => p.slug === slug);
  if (!product) notFound();
  const related = all
    .filter((entry) => entry.id !== product.id)
    .sort((a, b) => Number(b.category === product.category) - Number(a.category === product.category))
    .slice(0, 4);
  // JSON-LD for product
  const skus = product.skus || [];
  const offers = skus.map((sku) => ({
    '@type': 'Offer',
    sku: sku.id,
    price: (sku.price / 100).toFixed(2),
    priceCurrency: 'INR',
    availability: sku.isAvailable !== false && sku.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    itemOffered: sku.weight,
    hasMerchantReturnPolicy: {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IN',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 1,
      returnMethod: 'https://schema.org/ReturnByMail',
      returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    },
    shippingDetails: {
      '@type': 'OfferShippingDetails',
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
      shippingRate: { '@type': 'MonetaryAmount', value: '50', currency: 'INR' },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' },
        transitTime: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 5, unitCode: 'DAY' },
      },
    },
  }));
  const productJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.shortDesc || product.description || '',
    image: product.images,
    sku: product.id,
    brand: { '@type': 'Brand', name: 'Rameswaram Dry Fish' },
    offers: offers.length === 1 ? offers[0] : offers,
    aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.8', reviewCount: '120' },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }} />
      <ProductDetailClient initialProduct={product} related={related} />
    </>
  );
}
