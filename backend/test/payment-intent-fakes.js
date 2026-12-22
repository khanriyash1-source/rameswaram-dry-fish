'use strict';

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function createFakeFirestore() {
  const documents = new Map();
  let transactionQueue = Promise.resolve();

  function refFor(collectionName, id) {
    return {
      id,
      path: `${collectionName}/${id}`,
      async get() {
        const data = documents.get(`${collectionName}/${id}`);
        return {
          id,
          exists: data !== undefined,
          data: () => clone(data),
        };
      },
    };
  }

  function applySet(ref, data, options = {}) {
    const existing = documents.get(ref.path);
    const next = options.merge && existing
      ? { ...existing, ...clone(data) }
      : clone(data);
    documents.set(ref.path, next);
  }

  function allDocumentsFor(collectionName) {
    const prefix = `${collectionName}/`;
    const result = [];
    for (const [path, data] of documents.entries()) {
      if (!path.startsWith(prefix)) continue;
      const id = path.slice(prefix.length);
      if (id.includes('/')) continue;
      result.push({
        id,
        exists: true,
        data: () => clone(data),
      });
    }
    return result;
  }

  function makeQuery(collectionName, filters = [], limitCount = null) {
    return {
      where(field, operator, value) {
        return makeQuery(collectionName, [...filters, { field, operator, value }], limitCount);
      },
      limit(count) {
        return makeQuery(collectionName, filters, count);
      },
      async get() {
        let docs = allDocumentsFor(collectionName).filter((doc) => {
          const data = doc.data();
          for (const filter of filters) {
            if (filter.operator !== '==' || data[filter.field] !== filter.value) return false;
          }
          return true;
        });
        if (Number.isInteger(limitCount) && limitCount >= 0) {
          docs = docs.slice(0, limitCount);
        }
        return { docs, empty: docs.length === 0, size: docs.length };
      },
    };
  }

  return {
    collection(collectionName) {
      return {
        doc(id) {
          return refFor(collectionName, id);
        },
        where(field, operator, value) {
          return makeQuery(collectionName, [{ field, operator, value }]);
        },
        limit(count) {
          return makeQuery(collectionName, [], count);
        },
      };
    },
    runTransaction(callback) {
      const run = transactionQueue.then(async () => {
        const transaction = {
          async get(ref) {
            const data = documents.get(ref.path);
            return {
              id: ref.id,
              exists: data !== undefined,
              data: () => clone(data),
            };
          },
          set(ref, data, options) {
            applySet(ref, data, options);
          },
          update(ref, data) {
            applySet(ref, data, { merge: true });
          },
        };
        return callback(transaction);
      });
      transactionQueue = run.then(() => undefined, () => undefined);
      return run;
    },
    getDocument(collectionName, id) {
      return clone(documents.get(`${collectionName}/${id}`));
    },
    setDocument(collectionName, id, data) {
      documents.set(`${collectionName}/${id}`, clone(data));
    },
    updateDocument(collectionName, id, data) {
      const path = `${collectionName}/${id}`;
      documents.set(path, { ...documents.get(path), ...clone(data) });
    },
  };
}

module.exports = {
  createFakeFirestore,
};
