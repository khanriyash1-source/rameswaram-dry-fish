import { after, before, beforeEach, describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';

const PROJECT_ID = 'demo-rameswaram-dry-fish';
const RULES_PATH = fileURLToPath(new URL('../../firestore.rules', import.meta.url));
const OWNER_UID = 'owner-uid';
const OTHER_UID = 'other-uid';
const ADMIN_UID = 'admin-uid';
const ADMIN_EMAILS = [
  'godofwarvetri999@gmail.com',
  'riyashkhan07122004@gmail.com',
  'rameswaramdryfish1@gmail.com',
];
const REMOVED_TYPO_EMAIL = 'rameswarandryfish1@gmail.com';

const PRODUCT_DATA = {
  name: 'Test Product',
  slug: 'test-product',
  price: 100,
  isEnabled: true,
};

const PROFILE_DATA = {
  id: OWNER_UID,
  name: 'Owner',
  email: 'owner@example.com',
  phone: '+911234567890',
  avatar: 'https://example.com/avatar.png',
  isTamilLanguage: true,
  defaultAddressId: 'addr-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ORDER_DATA = {
  total: 100,
  status: 'PENDING',
};

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8085,
      rules: readFileSync(RULES_PATH, 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

function regularUser(uid = OWNER_UID, email = `${uid}@example.com`) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: true,
  });
}

function verifiedAdmin(uid = ADMIN_UID, email = ADMIN_EMAILS[0]) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: true,
  });
}

function unverifiedAdmin(email = ADMIN_EMAILS[0], uid = ADMIN_UID) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: false,
  });
}

function adminWithoutVerificationClaim(email = ADMIN_EMAILS[0], uid = ADMIN_UID) {
  return testEnv.authenticatedContext(uid, { email });
}

async function seedDocuments(entries) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [path, data] of entries) {
      await db.doc(path).set(data);
    }
  });
}

async function assertDeniedDocumentOperations(db, docPath, collectionPath, fixture) {
  await assertFails(db.doc(docPath).get());
  await assertFails(db.collection(collectionPath).get());
  await assertFails(db.doc(`${collectionPath}/new-document`).set(fixture));
  await assertFails(db.doc(docPath).update({ updated: true }));
  await assertFails(db.doc(docPath).delete());
}

describe('public product access', () => {
  test('unauthenticated users can read and list products', async () => {
    await seedDocuments([['admin_products/product-1', PRODUCT_DATA]]);
    const db = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(db.doc('admin_products/product-1').get());
    await assertSucceeds(db.collection('admin_products').get());
  });

  test('authenticated non-admin users can read and list products', async () => {
    await seedDocuments([['admin_products/product-1', PRODUCT_DATA]]);
    const db = regularUser().firestore();

    await assertSucceeds(db.doc('admin_products/product-1').get());
    await assertSucceeds(db.collection('admin_products').get());
  });

  test('unauthenticated users cannot create, update, or delete products', async () => {
    await seedDocuments([['admin_products/product-1', PRODUCT_DATA]]);
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('admin_products/product-1').update({ name: 'Changed' }));
    await assertFails(db.doc('admin_products/product-1').delete());
  });

  test('authenticated non-admin users cannot create, update, or delete products', async () => {
    await seedDocuments([['admin_products/product-1', PRODUCT_DATA]]);
    const db = regularUser().firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('admin_products/product-1').update({ name: 'Changed' }));
    await assertFails(db.doc('admin_products/product-1').delete());
  });

  test('verified allowlisted administrators can create, update, and delete products', async () => {
    await seedDocuments([['admin_products/product-1', PRODUCT_DATA]]);
    const db = verifiedAdmin().firestore();

    await assertSucceeds(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertSucceeds(db.doc('admin_products/product-1').update({ name: 'Changed' }));
    await assertSucceeds(db.doc('admin_products/product-1').delete());
  });
});

describe('administrator authentication', () => {
  for (const email of ADMIN_EMAILS) {
    test(`verified allowlisted administrator ${email} receives admin permissions`, async () => {
      await seedDocuments([
        ['admin_products/product-1', PRODUCT_DATA],
        [`users/${OWNER_UID}`, PROFILE_DATA],
        ['all_orders/order-1', ORDER_DATA],
      ]);
      const db = verifiedAdmin(ADMIN_UID, email).firestore();

      await assertSucceeds(db.doc('all_orders/order-1').get());
      await assertSucceeds(db.collection('all_orders').get());
      await assertSucceeds(db.doc(`users/${OWNER_UID}`).get());
      await assertSucceeds(db.doc('admin_products/new-product').set(PRODUCT_DATA));
      await assertSucceeds(db.doc('admin_products/product-1').update({ name: 'Changed' }));
      await assertSucceeds(db.doc('admin_products/product-1').delete());
    });

    test(`allowlisted administrator ${email} with email_verified=false is denied admin permissions`, async () => {
      await seedDocuments([
        ['admin_products/product-1', PRODUCT_DATA],
        [`users/${OWNER_UID}`, PROFILE_DATA],
        ['all_orders/order-1', ORDER_DATA],
      ]);
      const db = unverifiedAdmin(email).firestore();

      await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
      await assertFails(db.doc('admin_products/product-1').update({ name: 'Changed' }));
      await assertFails(db.doc('admin_products/product-1').delete());
      await assertFails(db.doc('all_orders/order-1').get());
      await assertFails(db.collection('all_orders').get());
      await assertFails(db.doc(`users/${OWNER_UID}`).get());
    });

    test(`allowlisted administrator ${email} without email_verified claim is denied admin permissions`, async () => {
      await seedDocuments([
        ['admin_products/product-1', PRODUCT_DATA],
        [`users/${OWNER_UID}`, PROFILE_DATA],
        ['all_orders/order-1', ORDER_DATA],
      ]);
      const db = adminWithoutVerificationClaim(email).firestore();

      await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
      await assertFails(db.doc('all_orders/order-1').get());
      await assertFails(db.collection('all_orders').get());
      await assertFails(db.doc(`users/${OWNER_UID}`).get());
    });
  }

  test('verified non-allowlisted user is denied admin permissions', async () => {
    await seedDocuments([
      ['admin_products/product-1', PRODUCT_DATA],
      [`users/${OWNER_UID}`, PROFILE_DATA],
      ['all_orders/order-1', ORDER_DATA],
    ]);
    const db = regularUser('non-admin-user', 'not-an-admin@example.com').firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('all_orders/order-1').get());
    await assertFails(db.collection('all_orders').get());
    await assertFails(db.doc(`users/${OWNER_UID}`).get());
  });

  test('removed typo administrator address is denied admin permissions', async () => {
    await seedDocuments([
      ['admin_products/product-1', PRODUCT_DATA],
      ['all_orders/order-1', ORDER_DATA],
    ]);
    const db = verifiedAdmin(ADMIN_UID, REMOVED_TYPO_EMAIL).firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('all_orders/order-1').get());
    await assertFails(db.collection('all_orders').get());
  });

  test('uppercase allowlisted email does not receive admin permissions', async () => {
    await seedDocuments([
      ['admin_products/product-1', PRODUCT_DATA],
      ['all_orders/order-1', ORDER_DATA],
    ]);
    const db = verifiedAdmin(ADMIN_UID, ADMIN_EMAILS[0].toUpperCase()).firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('all_orders/order-1').get());
    await assertFails(db.collection('all_orders').get());
  });

  test('allowlisted email with surrounding whitespace does not receive admin permissions', async () => {
    await seedDocuments([
      ['admin_products/product-1', PRODUCT_DATA],
      ['all_orders/order-1', ORDER_DATA],
    ]);
    const db = verifiedAdmin(ADMIN_UID, ` ${ADMIN_EMAILS[0]} `).firestore();

    await assertFails(db.doc('admin_products/new-product').set(PRODUCT_DATA));
    await assertFails(db.doc('all_orders/order-1').get());
  });
});

describe('user profile ownership and field restrictions', () => {
  test('a user can read their own profile', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertSucceeds(db.doc(`users/${OWNER_UID}`).get());
  });

  test('a user cannot read another user profile or list all profiles', async () => {
    await seedDocuments([
      [`users/${OWNER_UID}`, PROFILE_DATA],
      [`users/${OTHER_UID}`, { ...PROFILE_DATA, id: OTHER_UID, email: 'other@example.com' }],
    ]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OTHER_UID}`).get());
    await assertFails(db.collection('users').get());
  });

  test('unauthenticated users cannot read or list profiles', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).get());
    await assertFails(db.collection('users').get());
  });

  test('a user can create their own profile with only permitted creation fields', async () => {
    const db = regularUser(OWNER_UID).firestore();

    await assertSucceeds(db.doc(`users/${OWNER_UID}`).set(PROFILE_DATA));
  });

  test('profile creation with unauthorized fields is denied', async () => {
    const db = regularUser(OWNER_UID).firestore();

    for (const extraField of ['role', 'orderCount', 'totalSpent']) {
      await assertFails(db.doc(`users/${OWNER_UID}`).set({
        ...PROFILE_DATA,
        [extraField]: extraField === 'role' ? 'admin' : 1,
      }));
    }
  });

  test('a user cannot create another user profile', async () => {
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OTHER_UID}`).set({
      ...PROFILE_DATA,
      id: OTHER_UID,
      email: 'other@example.com',
    }));
  });

  test('a user can update permitted profile fields', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertSucceeds(db.doc(`users/${OWNER_UID}`).update({
      id: OWNER_UID,
      name: 'Updated Owner',
      email: 'updated@example.com',
      phone: '+919999999999',
      avatar: 'https://example.com/new-avatar.png',
      isTamilLanguage: false,
      defaultAddressId: 'addr-2',
      updatedAt: '2026-02-01T00:00:00.000Z',
    }));
  });

  test('updating createdAt is denied', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).update({
      createdAt: '2026-02-01T00:00:00.000Z',
    }));
  });

  test('client updates to orderCount or totalSpent are denied', async () => {
    await seedDocuments([[
      `users/${OWNER_UID}`,
      { ...PROFILE_DATA, orderCount: 3, totalSpent: 500 },
    ]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).update({ orderCount: 4 }));
    await assertFails(db.doc(`users/${OWNER_UID}`).update({ totalSpent: 900 }));
  });

  test('updating an unauthorized profile field is denied', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).update({ role: 'admin' }));
  });

  test('a non-owner cannot update or delete another user profile', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OTHER_UID).firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).update({ name: 'Changed' }));
    await assertFails(db.doc(`users/${OWNER_UID}`).delete());
  });

  test('a user cannot delete their own profile', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).delete());
  });

  test('an administrator can read and list user profiles', async () => {
    await seedDocuments([
      [`users/${OWNER_UID}`, PROFILE_DATA],
      [`users/${OTHER_UID}`, { ...PROFILE_DATA, id: OTHER_UID, email: 'other@example.com' }],
    ]);
    const db = verifiedAdmin().firestore();

    await assertSucceeds(db.doc(`users/${OWNER_UID}`).get());
    await assertSucceeds(db.collection('users').get());
  });

  test('an administrator cannot update or delete another user profile', async () => {
    await seedDocuments([[`users/${OWNER_UID}`, PROFILE_DATA]]);
    const db = verifiedAdmin().firestore();

    await assertFails(db.doc(`users/${OWNER_UID}`).update({ name: 'Admin Changed' }));
    await assertFails(db.doc(`users/${OWNER_UID}`).delete());
  });
});

describe('cart, addresses, and wishlist', () => {
  const subcollections = [
    { kind: 'cart', fixture: { productId: 'product-1', quantity: 1 } },
    { kind: 'addresses', fixture: { name: 'Owner', street: '1 Main Street' } },
    { kind: 'wishlist', fixture: { productId: 'product-1' } },
  ];

  for (const { kind, fixture } of subcollections) {
    describe(`users/{uid}/${kind}`, () => {
      const collectionPath = `users/${OWNER_UID}/${kind}`;
      const docPath = `${collectionPath}/doc-1`;

      test('owner can read, list, create, update, and delete own documents', async () => {
        await seedDocuments([[docPath, fixture]]);
        const db = regularUser(OWNER_UID).firestore();

        await assertSucceeds(db.doc(docPath).get());
        await assertSucceeds(db.collection(collectionPath).get());
        await assertSucceeds(db.doc(`${collectionPath}/new-doc`).set(fixture));
        await assertSucceeds(db.doc(docPath).update({ updated: true }));
        await assertSucceeds(db.doc(docPath).delete());
      });

      test('other authenticated users cannot access owner documents', async () => {
        await seedDocuments([[docPath, fixture]]);
        const db = regularUser(OTHER_UID).firestore();

        await assertDeniedDocumentOperations(db, docPath, collectionPath, fixture);
      });

      test('unauthenticated users cannot access owner documents', async () => {
        await seedDocuments([[docPath, fixture]]);
        const db = testEnv.unauthenticatedContext().firestore();

        await assertDeniedDocumentOperations(db, docPath, collectionPath, fixture);
      });

      test('administrators who are not the owner cannot access owner documents', async () => {
        await seedDocuments([[docPath, fixture]]);
        const db = verifiedAdmin().firestore();

        await assertDeniedDocumentOperations(db, docPath, collectionPath, fixture);
      });
    });
  }
});

describe('user orders', () => {
  const ownerCollectionPath = `users/${OWNER_UID}/orders`;
  const ownerOrderPath = `${ownerCollectionPath}/order-1`;
  const otherCollectionPath = `users/${OTHER_UID}/orders`;
  const otherOrderPath = `${otherCollectionPath}/order-2`;

  test('owners can read and list their own orders', async () => {
    await seedDocuments([
      [ownerOrderPath, ORDER_DATA],
      [otherOrderPath, ORDER_DATA],
    ]);
    const db = regularUser(OWNER_UID).firestore();

    await assertSucceeds(db.doc(ownerOrderPath).get());
    await assertSucceeds(db.collection(ownerCollectionPath).get());
  });

  test('owners cannot read or list another user orders', async () => {
    await seedDocuments([
      [ownerOrderPath, ORDER_DATA],
      [otherOrderPath, ORDER_DATA],
    ]);
    const db = regularUser(OWNER_UID).firestore();

    await assertFails(db.doc(otherOrderPath).get());
    await assertFails(db.collection(otherCollectionPath).get());
  });

  test('non-owner authenticated users cannot read or list another user orders', async () => {
    await seedDocuments([[ownerOrderPath, ORDER_DATA]]);
    const db = regularUser(OTHER_UID).firestore();

    await assertFails(db.doc(ownerOrderPath).get());
    await assertFails(db.collection(ownerCollectionPath).get());
  });

  test('unauthenticated users cannot read or list user orders', async () => {
    await seedDocuments([[ownerOrderPath, ORDER_DATA]]);
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(db.doc(ownerOrderPath).get());
    await assertFails(db.collection(ownerCollectionPath).get());
  });

  test('verified administrators can read and list user orders', async () => {
    await seedDocuments([
      [ownerOrderPath, ORDER_DATA],
      [otherOrderPath, ORDER_DATA],
    ]);
    const db = verifiedAdmin().firestore();

    await assertSucceeds(db.doc(ownerOrderPath).get());
    await assertSucceeds(db.collection(ownerCollectionPath).get());
    await assertSucceeds(db.doc(otherOrderPath).get());
    await assertSucceeds(db.collection(otherCollectionPath).get());
  });

  const orderWriteContexts = [
    ['owner', () => regularUser(OWNER_UID)],
    ['non-owner authenticated user', () => regularUser(OTHER_UID)],
    ['verified administrator', () => verifiedAdmin()],
    ['unauthenticated user', () => testEnv.unauthenticatedContext()],
  ];

  for (const [label, makeContext] of orderWriteContexts) {
    test(`${label} cannot create, update, or delete user order documents`, async () => {
      await seedDocuments([[ownerOrderPath, ORDER_DATA]]);
      const db = makeContext().firestore();

      await assertFails(db.doc(`${ownerCollectionPath}/new-order`).set(ORDER_DATA));
      await assertFails(db.doc(ownerOrderPath).update({ status: 'SHIPPED' }));
      await assertFails(db.doc(ownerOrderPath).delete());
    });
  }
});

describe('top-level all_orders', () => {
  const orderPath = 'all_orders/order-1';

  for (const email of ADMIN_EMAILS) {
    test(`verified allowlisted administrator ${email} can read and list all_orders`, async () => {
      await seedDocuments([[orderPath, ORDER_DATA]]);
      const db = verifiedAdmin(ADMIN_UID, email).firestore();

      await assertSucceeds(db.doc(orderPath).get());
      await assertSucceeds(db.collection('all_orders').get());
    });
  }

  test('unauthenticated users cannot read or list all_orders', async () => {
    await seedDocuments([[orderPath, ORDER_DATA]]);
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(db.doc(orderPath).get());
    await assertFails(db.collection('all_orders').get());
  });

  test('authenticated non-admin users cannot read or list all_orders', async () => {
    await seedDocuments([[orderPath, ORDER_DATA]]);
    const db = regularUser().firestore();

    await assertFails(db.doc(orderPath).get());
    await assertFails(db.collection('all_orders').get());
  });

  const allOrderWriteContexts = [
    ['authenticated non-admin user', () => regularUser()],
    ['verified administrator', () => verifiedAdmin()],
    ['unauthenticated user', () => testEnv.unauthenticatedContext()],
  ];

  for (const [label, makeContext] of allOrderWriteContexts) {
    test(`${label} cannot create, update, or delete all_orders documents`, async () => {
      await seedDocuments([[orderPath, ORDER_DATA]]);
      const db = makeContext().firestore();

      await assertFails(db.doc('all_orders/new-order').set(ORDER_DATA));
      await assertFails(db.doc(orderPath).update({ status: 'SHIPPED' }));
      await assertFails(db.doc(orderPath).delete());
    });
  }
});

describe('sensitive collections', () => {
  const sensitiveCollections = [
    {
      name: 'payment_intents',
      collectionPath: 'payment_intents',
      docPath: 'payment_intents/doc-1',
    },
    {
      name: 'order_anomalies',
      collectionPath: 'order_anomalies',
      docPath: 'order_anomalies/doc-1',
    },
    {
      name: 'webhook_events',
      collectionPath: 'webhook_events',
      docPath: 'webhook_events/doc-1',
    },
    {
      name: 'razorpay_order_index',
      collectionPath: 'razorpay_order_index',
      docPath: 'razorpay_order_index/doc-1',
    },
    {
      name: 'users/{uid}/counter_events',
      collectionPath: `users/${OWNER_UID}/counter_events`,
      docPath: `users/${OWNER_UID}/counter_events/event-1`,
    },
  ];

  const sensitiveContexts = [
    ['unauthenticated user', () => testEnv.unauthenticatedContext()],
    ['normal authenticated user', () => regularUser(OWNER_UID)],
    ['verified administrator', () => verifiedAdmin()],
  ];

  for (const { name, collectionPath, docPath } of sensitiveCollections) {
    describe(name, () => {
      for (const [label, makeContext] of sensitiveContexts) {
        test(`${label} is denied all reads, lists, creates, updates, and deletes`, async () => {
          await seedDocuments([[docPath, { seeded: true }]]);
          const db = makeContext().firestore();

          await assertDeniedDocumentOperations(db, docPath, collectionPath, { created: true });
        });
      }
    });
  }
});

describe('default deny behaviour', () => {
  const unmatchedCollections = [
    {
      collectionPath: 'unmatched_collection',
      docPath: 'unmatched_collection/doc-1',
    },
    {
      collectionPath: `users/${OWNER_UID}/unknown_subcollection`,
      docPath: `users/${OWNER_UID}/unknown_subcollection/doc-1`,
    },
  ];

  const unmatchedContexts = [
    ['unauthenticated user', () => testEnv.unauthenticatedContext()],
    ['normal authenticated user', () => regularUser(OWNER_UID)],
    ['verified administrator', () => verifiedAdmin()],
  ];

  for (const [label, makeContext] of unmatchedContexts) {
    test(`${label} is denied access to unmatched document and collection paths`, async () => {
      await seedDocuments(
        unmatchedCollections.map(({ docPath }) => [docPath, { seeded: true }]),
      );
      const db = makeContext().firestore();

      for (const { collectionPath, docPath } of unmatchedCollections) {
        await assertDeniedDocumentOperations(db, docPath, collectionPath, { created: true });
      }
    });
  }
});
