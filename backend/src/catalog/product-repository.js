'use strict';

const PRODUCT_COLLECTION = 'admin_products';
const BATCH_SIZE = 100;
const FIELD_QUERY_BATCH_SIZE = 10;
const MAX_DOCUMENT_ID_LENGTH = 200;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

function normalizeRequestedIds(productIds) {
  if (!Array.isArray(productIds)) {
    throw new TypeError('productIds must be an array');
  }
  const unique = new Set();
  for (const productId of productIds) {
    if (typeof productId !== 'string' || productId.trim() === '') {
      throw new TypeError('productIds must contain non-empty strings');
    }
    const normalized = productId.trim();
    if (
      normalized === '.' ||
      normalized === '..' ||
      normalized.includes('/') ||
      normalized.includes('\\') ||
      normalized.length > MAX_DOCUMENT_ID_LENGTH ||
      CONTROL_CHARACTERS.test(normalized)
    ) {
      throw new TypeError('productIds must contain valid document IDs');
    }
    unique.add(normalized);
  }
  return [...unique];
}

function normalizeCollectionName(collectionName) {
  if (typeof collectionName !== 'string' || collectionName.trim() === '') {
    throw new TypeError('collectionName must be a non-empty string');
  }
  const normalized = collectionName.trim();
  if (CONTROL_CHARACTERS.test(normalized)) {
    throw new TypeError('collectionName must not contain control characters');
  }
  return normalized;
}

function resolveProductId(data, documentId) {
  if (data && typeof data.id === 'string' && data.id.trim() !== '') {
    return data.id.trim();
  }
  return documentId;
}

function toProductRecord(snapshot, fallbackId) {
  if (!snapshot) return null;
  if (snapshot.exists === false) return null;
  const data = typeof snapshot.data === 'function' ? snapshot.data() : snapshot.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const documentId = typeof snapshot.id === 'string' && snapshot.id.trim() !== ''
    ? snapshot.id.trim()
    : fallbackId;
  return {
    ...data,
    docId: documentId,
    id: resolveProductId(data, documentId),
  };
}

async function fetchWithGetAll(firestore, references) {
  const snapshots = await firestore.getAll(...references);
  return references.map((reference, index) => toProductRecord(snapshots[index], reference.id));
}

async function fetchIndividually(references) {
  const snapshots = await Promise.all(references.map((reference) => reference.get()));
  return references.map((reference, index) => toProductRecord(snapshots[index], reference.id));
}

function addRecord(recordsByDocId, record) {
  if (!record || typeof record.docId !== 'string' || record.docId === '') return;
  if (!recordsByDocId.has(record.docId)) {
    recordsByDocId.set(record.docId, record);
  }
}

async function fetchByIdField(collection, ids, recordsByDocId) {
  if (ids.length === 0 || typeof collection.where !== 'function') return;
  for (let offset = 0; offset < ids.length; offset += FIELD_QUERY_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + FIELD_QUERY_BATCH_SIZE);
    const query = collection.where('id', 'in', batch);
    if (!query || typeof query.get !== 'function') return;
    const snapshot = await query.get();
    const documents = snapshot && Array.isArray(snapshot.docs) ? snapshot.docs : [];
    for (const document of documents) {
      addRecord(recordsByDocId, toProductRecord(document, document.id));
    }
  }
}

function createProductRepository({ firestore, collectionName = PRODUCT_COLLECTION } = {}) {
  if (!firestore || typeof firestore.collection !== 'function') {
    throw new TypeError('A Firestore instance with collection() is required');
  }
  const normalizedCollectionName = normalizeCollectionName(collectionName);

  async function getByIds(productIds) {
    const ids = normalizeRequestedIds(productIds);
    if (ids.length === 0) return [];

    const collection = firestore.collection(normalizedCollectionName);
    const references = ids.map((id) => collection.doc(id));
    const useGetAll = typeof firestore.getAll === 'function';
    const recordsByDocId = new Map();

    for (let offset = 0; offset < references.length; offset += BATCH_SIZE) {
      const batch = references.slice(offset, offset + BATCH_SIZE);
      const batchRecords = useGetAll
        ? await fetchWithGetAll(firestore, batch)
        : await fetchIndividually(batch);
      for (const record of batchRecords) {
        addRecord(recordsByDocId, record);
      }
    }

    await fetchByIdField(collection, ids, recordsByDocId);

    return [...recordsByDocId.values()];
  }

  return Object.freeze({ getByIds });
}

module.exports = {
  BATCH_SIZE,
  FIELD_QUERY_BATCH_SIZE,
  MAX_DOCUMENT_ID_LENGTH,
  PRODUCT_COLLECTION,
  createFirestoreProductRepository: createProductRepository,
  createProductRepository,
  normalizeCollectionName,
  normalizeRequestedIds,
  toProductRecord,
};
