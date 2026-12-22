import { db } from './firebase';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

export interface SKU {
  id: string;
  weight: string;
  weightInGrams: number;
  price: number;
  mrp: number;
  stock: number;
  isAvailable: boolean;
}

export interface Product {
  id: string;
  name: string;
  nameTamil?: string;
  slug: string;
  description?: string;
  shortDesc?: string;
  category: string;
  images: string[];
  skus: SKU[];
  tags: string[];
  isFeatured: boolean;
  isBestseller: boolean;
  rating: number;
  reviewCount: number;
  isEnabled: boolean;
}

export interface CartItem {
  id: string;
  productId: string;
  productName: string;
  productImage: string;
  selectedSkuId: string;
  weight: string;
  price: number;
  mrp: number;
  quantity: number;
  maxQuantity: number;
  productSlug: string;
}

export interface Address {
  id: string;
  name: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
  label?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  avatar?: string;
  defaultAddressId?: string;
  isTamilLanguage: boolean;
  totalSpent: number;
  orderCount: number;
  createdAt: string;
}

export interface UserProfileIdentity {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  photoURL?: string | null;
}

export interface OrderItem {
  productId: string;
  productName: string;
  productImage: string;
  weight: string;
  quantity: number;
  price: number;
}

function castDocs<T>(snapshot: Awaited<ReturnType<typeof getDocs>>): T[] {
  return snapshot.docs.map((snapshotDoc) => ({
    ...(snapshotDoc.data() as Record<string, unknown>),
    id: snapshotDoc.id,
  })) as T[];
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) ? numeric : undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

export function resolveImagePath(filename: string | undefined | null): string {
  if (!filename) return '';
  const raw = String(filename).trim();
  // file:// or emulator URLs -> extract basename and map to /products/
  if (raw.startsWith('file://') || raw.includes('10.0.2.2') || raw.includes('localhost:4000') || raw.includes('android_asset')) {
    const base = raw.split('/').pop()?.split('?')[0] || '';
    if (!base) return '';
    // public/products only has .jpg, map .png -> .jpg for local
    const normalized = base.toLowerCase().endsWith('.png') ? base.replace(/\.png$/i, '.jpg') : base;
    return `/products/${normalized}`;
  }
  if (/^https?:\/\//.test(raw)) {
    if (raw.includes('cloudinary.com') || raw.includes('firebasestorage.googleapis.com') || raw.includes('rameswaramdryfish')) return raw;
    const base = raw.split('/').pop()?.split('?')[0] || '';
    if (base.match(/\.(jpg|jpeg|png|webp)$/i)) {
      const normalized = base.toLowerCase().endsWith('.png') ? base.replace(/\.png$/i, '.jpg') : base;
      return `/products/${normalized}`;
    }
    return raw;
  }
  const normalized = raw.toLowerCase().endsWith('.png') ? raw.replace(/\.png$/i, '.jpg') : raw;
  return normalized.startsWith('/') ? normalized : `/products/${normalized}`;
}

function normalizeProduct(raw: unknown): Product {
  // Handle schema variations: enabled vs isEnabled, nameTa vs nameTamil, featured vs isFeatured, etc.
  const p = isRecord(raw) ? raw : {};
  const id = asString(p.id) ?? '';
  const skus: SKU[] = (Array.isArray(p.skus) ? p.skus : [])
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
  const fallbackPrice = asNumber(p.price);
  if (skus.length === 0 && fallbackPrice && fallbackPrice > 0) {
    skus.push({
      id: `${id || 'p'}-250g`,
      weight: '250g',
      weightInGrams: 250,
      price: fallbackPrice,
      mrp: asNumber(p.mrp) ?? fallbackPrice,
      stock: 30,
      isAvailable: true,
    });
  }
  const enabledValue = p.isEnabled ?? p.enabled;
  return {
    id,
    name: asString(p.name) ?? '',
    nameTamil: asString(p.nameTamil) ?? asString(p.nameTa) ?? asString(p.nameT) ?? undefined,
    slug: asString(p.slug) ?? '',
    description: asString(p.description),
    shortDesc: asString(p.shortDesc),
    category: asString(p.category) ?? '',
    images: stringArray(p.images).map(resolveImagePath).filter(Boolean),
    skus,
    tags: stringArray(p.tags),
    isFeatured: typeof p.isFeatured === 'boolean' ? p.isFeatured : p.featured === true,
    isBestseller: typeof p.isBestseller === 'boolean' ? p.isBestseller : p.bestseller === true,
    rating: asNumber(p.rating) ?? 4.8,
    reviewCount: asNumber(p.reviewCount) ?? 120,
    isEnabled: enabledValue === undefined || enabledValue === null ? true : enabledValue === true,
  };
}

export function normalizeImages(product: Product): Product {
  return normalizeProduct(product);
}

function isProductEnabled(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  const value = raw.isEnabled ?? raw.enabled;
  return value === true || value === undefined || value === null;
}

function firestoreValueToJs(value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (typeof value.stringValue === 'string') return value.stringValue;
  if (typeof value.integerValue === 'string' || typeof value.integerValue === 'number') return Number(value.integerValue);
  if (typeof value.doubleValue === 'string' || typeof value.doubleValue === 'number') return Number(value.doubleValue);
  if (typeof value.booleanValue === 'boolean') return value.booleanValue;
  if (isRecord(value.arrayValue)) {
    const values = value.arrayValue.values;
    return Array.isArray(values) ? values.map(firestoreValueToJs) : [];
  }
  if (isRecord(value.mapValue)) {
    const fields = isRecord(value.mapValue.fields) ? value.mapValue.fields : {};
    return Object.fromEntries(
      Object.entries(fields).map(([key, entry]) => [key, firestoreValueToJs(entry)])
    );
  }
  if ('nullValue' in value) return null;
  return value;
}

async function fetchProductsREST(): Promise<Product[]> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) throw new Error('Missing Firebase env');
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/admin_products?pageSize=100&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text().catch(() => res.statusText);
    throw new Error(`REST ${res.status}: ${txt}`);
  }
  const json: unknown = await res.json();
  const docs = isRecord(json) && Array.isArray(json.documents) ? json.documents : [];
  const all = docs.filter(isRecord).map((document) => {
    const name = asString(document.name) ?? '';
    const id = name.split('/').pop() || name;
    const fields = isRecord(document.fields) ? document.fields : {};
    const plain: UnknownRecord = { id };
    for (const [key, value] of Object.entries(fields)) plain[key] = firestoreValueToJs(value);
    // REST returns id as field too, prefer doc id
    if (plain.id && plain.id !== id) plain.docId = plain.id;
    plain.id = id;
    return normalizeProduct(plain);
  });
  return all.filter(isProductEnabled);
}

let _productCache: Product[] | null = null;
let _cacheAt = 0;
const CACHE_TTL = 60_000;

export async function getProducts(): Promise<Product[]> {
  if (_productCache && Date.now() - _cacheAt < CACHE_TTL) return _productCache;
  const productsCollection = collection(db, 'admin_products');
  // Try SDK with 4s timeout, fallback to REST (bypasses WebChannel offline bug on Vercel)
  const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
  try {
    const productSnapshot = await Promise.race([getDocs(productsCollection), timeout(4000)]);
    const all = castDocs<UnknownRecord>(productSnapshot).map(normalizeProduct);
    const filtered = all.filter(isProductEnabled);
    _productCache = filtered;
    _cacheAt = Date.now();
    return filtered;
  } catch (e) {
    console.warn('Firestore SDK failed, falling back to REST', e);
    const all = await fetchProductsREST();
    _productCache = all;
    _cacheAt = Date.now();
    return all;
  }
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
  try {
    const productsCollection = collection(db, 'admin_products');
    // Try slug query first (without isEnabled filter)
    const productSnapshot = await Promise.race([getDocs(query(productsCollection, where('slug', '==', slug))), timeout(4000)]);
    if (productSnapshot.empty) {
      // fallback: fetch all and find by slug client-side (handles inconsistent isEnabled)
      const allSnap = await Promise.race([getDocs(productsCollection), timeout(4000)]);
      const found = castDocs<UnknownRecord>(allSnap).find((entry) => entry.slug === slug || entry.id === slug);
      if (!found) return null;
      if (!isProductEnabled(found)) return null;
      return normalizeProduct(found);
    }
    const raw = { id: productSnapshot.docs[0].id, ...productSnapshot.docs[0].data() };
    if (!isProductEnabled(raw)) return null;
    return normalizeProduct(raw);
  } catch {
    // REST fallback via getProducts
    const all = await getProducts();
    const found = all.find((p) => p.slug === slug || p.id === slug);
    return found || null;
  }
}

export async function getProductsByCategory(categorySlug: string): Promise<Product[]> {
  try {
    const productsCollection = collection(db, 'admin_products');
    const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
    const productSnapshot = await Promise.race([getDocs(query(productsCollection, where('category', '==', categorySlug))), timeout(4000)]);
    return castDocs<UnknownRecord>(productSnapshot).map(normalizeProduct).filter(isProductEnabled);
  } catch {
    const all = await getProducts();
    return all.filter((p) => p.category === categorySlug);
  }
}

export async function getFeaturedProducts(): Promise<Product[]> {
  try {
    const productsCollection = collection(db, 'admin_products');
    const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
    const productSnapshot = await Promise.race([getDocs(productsCollection), timeout(4000)]);
    return castDocs<UnknownRecord>(productSnapshot).map(normalizeProduct).filter((product) => product.isFeatured && isProductEnabled(product));
  } catch {
    const all = await getProducts();
    return all.filter((product) => product.isFeatured);
  }
}

export async function getBestsellerProducts(): Promise<Product[]> {
  try {
    const productsCollection = collection(db, 'admin_products');
    const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
    const productSnapshot = await Promise.race([getDocs(productsCollection), timeout(4000)]);
    return castDocs<UnknownRecord>(productSnapshot).map(normalizeProduct).filter((product) => product.isBestseller && isProductEnabled(product));
  } catch {
    const all = await getProducts();
    return all.filter((product) => product.isBestseller);
  }
}

export async function getUserCart(userId: string): Promise<CartItem[]> {
  const cartCollection = collection(db, `users/${userId}/cart`);
  const cartSnapshot = await getDocs(cartCollection);
  return castDocs<CartItem>(cartSnapshot);
}

export async function addOrUpdateCartItem(userId: string, cartItem: CartItem): Promise<void> {
  const cartRef = doc(db, `users/${userId}/cart`, cartItem.id);
  await updateDoc(cartRef, { ...cartItem });
}

export async function upsertCartItem(userId: string, cartItem: CartItem): Promise<void> {
  const cartRef = doc(db, `users/${userId}/cart`, cartItem.id);
  await setDoc(cartRef, { ...cartItem }, { merge: true });
}

export async function removeCartItem(userId: string, cartItemId: string): Promise<void> {
  await deleteDoc(doc(db, `users/${userId}/cart`, cartItemId));
}

export async function removableCartItem(userId: string, cartItemId: string): Promise<void> {
  await deleteDoc(doc(db, `users/${userId}/cart`, cartItemId));
}

export async function clearUserCart(userId: string): Promise<void> {
  const cartCollection = collection(db, `users/${userId}/cart`);
  const cartSnapshot = await getDocs(cartCollection);
  const batch = writeBatch(db);
  cartSnapshot.docs.forEach((snapshotDoc) => batch.delete(snapshotDoc.ref));
  await batch.commit();
}

export async function getUserAddresses(userId: string): Promise<Address[]> {
  const addressesCollection = collection(db, `users/${userId}/addresses`);
  const addressesSnapshot = await getDocs(addressesCollection);
  return castDocs<Address>(addressesSnapshot);
}

export async function addOrUpdateAddress(userId: string, address: Address): Promise<Address> {
  const trimmedId = address.id?.trim();
  const data: Omit<Address, 'id'> = {
    name: address.name,
    phone: address.phone,
    street: address.street,
    city: address.city,
    state: address.state,
    pincode: address.pincode,
    isDefault: address.isDefault,
    ...(address.label !== undefined ? { label: address.label } : {}),
  };
  if (trimmedId) {
    await updateDoc(doc(db, `users/${userId}/addresses`, trimmedId), data);
    return { ...address, id: trimmedId };
  }

  const newAddressRef = await addDoc(collection(db, `users/${userId}/addresses`), data);
  return { ...address, id: newAddressRef.id };
}

export async function deleteAddress(userId: string, addressId: string): Promise<void> {
  const id = addressId?.trim();
  if (!id) {
    throw new Error('Invalid address id');
  }
  await deleteDoc(doc(db, `users/${userId}/addresses`, id));
}

export async function getUserProfile(userId: string): Promise<UserProfile | null> {
  const userRef = doc(db, 'users', userId);
  const userSnap = await getDoc(userRef);
  return userSnap.exists() ? ({ id: userSnap.id, ...userSnap.data() } as UserProfile) : null;
}

export async function updateUserProfile(userId: string, userData: Partial<UserProfile>): Promise<void> {
  await updateDoc(doc(db, 'users', userId), userData);
}

function getNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function toUserProfile(userId: string, data: Record<string, unknown>): UserProfile {
  return {
    id: getNonEmptyString(data.id) ?? userId,
    name: getNonEmptyString(data.name) ?? '',
    email: getNonEmptyString(data.email) ?? '',
    phone: getNonEmptyString(data.phone),
    avatar: getNonEmptyString(data.avatar),
    defaultAddressId: getNonEmptyString(data.defaultAddressId),
    isTamilLanguage: data.isTamilLanguage === true,
    totalSpent: typeof data.totalSpent === 'number' && Number.isFinite(data.totalSpent) ? data.totalSpent : 0,
    orderCount: typeof data.orderCount === 'number' && Number.isFinite(data.orderCount) ? data.orderCount : 0,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  };
}

const profileInitInFlight = new Map<string, Promise<UserProfile>>();

export function ensureUserProfile(user: UserProfileIdentity): Promise<UserProfile> {
  const uid = getNonEmptyString(user.uid);
  if (!uid) {
    return Promise.reject(new Error('A signed-in user is required to initialize a profile.'));
  }

  const pending = profileInitInFlight.get(uid);
  if (pending) return pending;

  const promise = Promise.resolve()
    .then(() => runTransaction(db, async (transaction) => {
      const userRef = doc(db, 'users', uid);
      const userSnap = await transaction.get(userRef);
      const identity = {
        id: uid,
        name: getNonEmptyString(user.displayName) ?? '',
        email: getNonEmptyString(user.email) ?? '',
        phone: getNonEmptyString(user.phoneNumber),
        avatar: getNonEmptyString(user.photoURL),
      };

      if (!userSnap.exists()) {
        const newProfile: Record<string, string> = {
          id: identity.id,
          name: identity.name,
          email: identity.email,
          createdAt: new Date().toISOString(),
        };
        if (identity.phone) newProfile.phone = identity.phone;
        if (identity.avatar) newProfile.avatar = identity.avatar;
        transaction.set(userRef, newProfile);
        return toUserProfile(uid, newProfile);
      }

      const data = (userSnap.data() ?? {}) as Record<string, unknown>;
      const updates: Record<string, string> = {};

      if (!getNonEmptyString(data.id)) updates.id = identity.id;
      if (!getNonEmptyString(data.name) && (!('name' in data) || identity.name)) updates.name = identity.name;
      if (!getNonEmptyString(data.email) && (!('email' in data) || identity.email)) updates.email = identity.email;
      if (identity.phone && !getNonEmptyString(data.phone)) updates.phone = identity.phone;
      if (identity.avatar && !getNonEmptyString(data.avatar)) updates.avatar = identity.avatar;

      if (Object.keys(updates).length > 0) {
        transaction.update(userRef, updates);
      }
      return toUserProfile(uid, { ...data, ...updates });
    }))
    .finally(() => {
      profileInitInFlight.delete(uid);
    });

  profileInitInFlight.set(uid, promise);
  return promise;
}

export interface OrderTimelineEntry {
  status: string;
  timestamp: string;
  description: string;
}

export interface Order {
  id: string;
  userId: string;
  orderNumber?: string;
  items: OrderItem[];
  shippingAddress: Address;
  paymentMethod: 'COD' | 'RAZORPAY';
  paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | string;
  paymentId?: string;
  razorpayOrderId?: string;
  paymentVerifiedAt?: string;
  cod?: {
    status: 'PENDING' | 'COLLECTED' | string;
    collectedAt?: string;
    collectedBy?: string | null;
  };
  timeline?: OrderTimelineEntry[];
  subtotal: number;
  deliveryCharge: number;
  discount: number;
  total: number;
  status: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export async function getUserOrders(userId: string): Promise<Order[]> {
  const ordersCollection = collection(db, `users/${userId}/orders`);
  const ordersSnapshot = await getDocs(query(ordersCollection));
  return castDocs<Order>(ordersSnapshot);
}

export async function getOrder(userId: string, orderId: string): Promise<Order | null> {
  const orderRef = doc(db, `users/${userId}/orders`, orderId);
  const orderSnap = await getDoc(orderRef);
  return orderSnap.exists() ? ({ id: orderSnap.id, ...orderSnap.data() } as Order) : null;
}
