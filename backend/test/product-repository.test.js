'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PRODUCT_COLLECTION,
  createProductRepository,
  normalizeRequestedIds,
  toProductRecord,
} = require('../src/catalog/product-repository');

function createMockFirestore(records, { useGetAll = true } = {}) {
  const calls = {
    collections: [],
    documents: [],
    getAll: 0,
    individualGets: 0,
    where: [],
    whereGets: 0,
  };

  const firestore = {
    collection(name) {
      calls.collections.push(name);
      return {
        doc(id) {
          calls.documents.push(id);
          return {
            id,
            async get() {
              calls.individualGets += 1;
              const data = records[id];
              return {
                id,
                exists: data !== undefined,
                data: () => data,
              };
            },
          };
        },
        where(field, operator, values) {
          calls.where.push({ field, operator, values: [...values] });
          return {
            async get() {
              calls.whereGets += 1;
              const documents = Object.entries(records)
                .filter(([, data]) => data && values.includes(data[field]))
                .map(([id, data]) => ({
                  id,
                  exists: true,
                  data: () => data,
                }));
              return { docs: documents };
            },
          };
        },
      };
    },
  };

  if (useGetAll) {
    firestore.getAll = async (...references) => {
      calls.getAll += 1;
      return references.map((reference) => {
        const data = records[reference.id];
        return {
          id: reference.id,
          exists: data !== undefined,
          data: () => data,
        };
      });
    };
  }

  return { firestore, calls };
}

test('repository reads admin_products documents with getAll and resolves both ID forms', async () => {
  const records = {
    p1: { id: 'field-p1', name: 'Product 1', skus: [] },
    p2: { name: 'Product 2', skus: [] },
  };
  const { firestore, calls } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds([' p1 ', 'p1', 'p2', 'missing']);

  assert.deepEqual(calls.collections, [PRODUCT_COLLECTION]);
  assert.deepEqual(calls.documents, ['p1', 'p2', 'missing']);
  assert.equal(calls.getAll, 1);
  assert.equal(products.length, 2);
  assert.deepEqual(products[0], {
    id: 'field-p1',
    docId: 'p1',
    name: 'Product 1',
    skus: [],
  });
  assert.deepEqual(products[1], {
    id: 'p2',
    docId: 'p2',
    name: 'Product 2',
    skus: [],
  });
});

test('repository falls back to the product id field when it differs from the document ID', async () => {
  const records = {
    p1: { id: 'field-p1', name: 'Product 1', skus: [] },
  };
  const { firestore, calls } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds(['field-p1']);

  assert.deepEqual(calls.documents, ['field-p1']);
  assert.deepEqual(calls.where, [{ field: 'id', operator: 'in', values: ['field-p1'] }]);
  assert.equal(calls.whereGets, 1);
  assert.deepEqual(products, [
    { id: 'field-p1', docId: 'p1', name: 'Product 1', skus: [] },
  ]);
});

test('repository deduplicates records resolved by document ID and id field', async () => {
  const records = {
    p1: { id: 'field-p1', name: 'Product 1', skus: [] },
  };
  const { firestore, calls } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds(['p1', 'field-p1']);

  assert.equal(calls.whereGets, 1);
  assert.deepEqual(products, [
    { id: 'field-p1', docId: 'p1', name: 'Product 1', skus: [] },
  ]);
});

test('repository returns both records on a document-ID and id-field collision for service detection', async () => {
  const records = {
    p1: { id: 'x', name: 'Product A', skus: [] },
    x: { id: 'b', name: 'Product B', skus: [] },
  };
  const { firestore, calls } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds(['x']);

  assert.equal(calls.whereGets, 1);
  assert.deepEqual(
    products.map((product) => [product.docId, product.id]),
    [['x', 'b'], ['p1', 'x']]
  );
});

test('repository batches large document reads', async () => {
  const records = {};
  const ids = [];
  for (let index = 0; index < 101; index += 1) {
    const id = `p${index}`;
    ids.push(id);
    records[id] = { id, name: `Product ${index}` };
  }
  const { firestore, calls } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds(ids);

  assert.equal(calls.getAll, 2);
  assert.equal(products.length, 101);
});

test('repository supports individual document reads when getAll is unavailable', async () => {
  const records = {
    p1: { id: 'p1', name: 'Product 1' },
    p2: { id: 'p2', name: 'Product 2' },
  };
  const { firestore, calls } = createMockFirestore(records, { useGetAll: false });
  const repository = createProductRepository({ firestore, collectionName: 'custom_products' });

  const products = await repository.getByIds(['p2', 'p1']);

  assert.deepEqual(calls.collections, ['custom_products']);
  assert.equal(calls.getAll, 0);
  assert.equal(calls.individualGets, 2);
  assert.deepEqual(products.map((product) => product.id), ['p2', 'p1']);
});

test('repository returns an empty array for no requested IDs without reading Firestore', async () => {
  const { firestore, calls } = createMockFirestore({});
  const repository = createProductRepository({ firestore });

  assert.deepEqual(await repository.getByIds([]), []);
  assert.deepEqual(calls.collections, []);
  assert.equal(calls.getAll, 0);
});

test('repository skips missing and malformed documents', async () => {
  const records = {
    p1: { id: 'p1', name: 'Product 1' },
    broken: null,
  };
  const { firestore } = createMockFirestore(records);
  const repository = createProductRepository({ firestore });

  const products = await repository.getByIds(['p1', 'missing', 'broken']);

  assert.deepEqual(products, [{ id: 'p1', docId: 'p1', name: 'Product 1' }]);
});

test('repository input and construction validation rejects malformed arguments', async () => {
  assert.throws(() => createProductRepository(), TypeError);
  assert.throws(() => createProductRepository({ firestore: {} }), TypeError);
  assert.throws(
    () => createProductRepository({ firestore: { collection() {} }, collectionName: ' ' }),
    TypeError
  );
  assert.throws(() => normalizeRequestedIds('p1'), TypeError);
  assert.throws(() => normalizeRequestedIds(['']), TypeError);
  assert.throws(() => normalizeRequestedIds([123]), TypeError);
  for (const productId of ['..', '.', 'a/b', 'a\\b']) {
    assert.throws(() => normalizeRequestedIds([productId]), TypeError);
  }

  const repository = createProductRepository({ firestore: createMockFirestore({}).firestore });
  await assert.rejects(() => repository.getByIds(null), TypeError);
});

test('toProductRecord returns null for absent snapshots and falls back to document ID', () => {
  assert.equal(toProductRecord({ exists: false, id: 'p1', data: () => ({}) }, 'p1'), null);
  assert.equal(toProductRecord(null, 'p1'), null);
  assert.deepEqual(
    toProductRecord({ exists: true, id: 'doc-id', data: () => ({ name: 'Product' }) }, 'fallback'),
    { id: 'doc-id', docId: 'doc-id', name: 'Product' }
  );
});
