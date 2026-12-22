'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createAndroidVersionMiddleware } = require('../src/middleware/request-policy');
const { createRateLimiter } = require('../src/middleware/rate-limit');
const { createUploadRouter, detectImageMime } = require('../src/routes/upload');

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('test-image-body'),
]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
]);

function authMiddleware(req, res, next) {
  const header = req.get('authorization') || '';
  if (header === 'Bearer admin-token') {
    req.user = { uid: 'admin', email: 'admin@example.com' };
    return next();
  }
  if (header === 'Bearer user-token') {
    req.user = { uid: 'user', email: 'user@example.com' };
    return next();
  }
  return res.status(401).json({ success: false, code: 'UNAUTHENTICATED' });
}

function adminAuthMiddleware(req, res, next) {
  if (req.user && req.user.uid === 'admin') return next();
  return res.status(403).json({ success: false, code: 'FORBIDDEN' });
}

async function withUploadServer(options, callback) {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rdf-upload-test-'));
  const uploads = [];
  const cloudinary = {
    uploader: {
      async upload(filePath, uploadOptions) {
        assert.equal(fs.existsSync(filePath), true);
        uploads.push({ filePath, uploadOptions });
        return {
          secure_url: 'https://res.cloudinary.com/demo/image/upload/safe-name.png',
          public_id: 'rameswaram-dry-fish/safe-name',
        };
      },
    },
  };
  const app = express();
  app.use(
    '/api/v1',
    createUploadRouter({
      authMiddleware,
      adminAuthMiddleware,
      clientPolicyMiddleware: createAndroidVersionMiddleware({ minVersionCode: 5 }),
      cloudinary,
      uploadDir,
      ...options,
    })
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await callback({
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      uploadDir,
      uploads,
    });
  } finally {
    server.close();
    await once(server, 'close');
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
}

function uploadRequest(baseUrl, bytes, type, headers = {}, field = 'image') {
  const form = new FormData();
  if (bytes) form.append(field, new Blob([bytes], { type }), 'photo');
  return fetch(`${baseUrl}/api/v1/upload`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer admin-token',
      'x-app-platform': 'android',
      'x-app-version-code': '5',
      ...headers,
    },
    body: form,
  });
}

test('upload route requires authentication, admin role, and a supported app version', async () => {
  await withUploadServer({}, async ({ baseUrl, uploads }) => {
    const unauthenticated = await uploadRequest(baseUrl, PNG_BYTES, 'image/png', {
      authorization: '',
    });
    assert.equal(unauthenticated.status, 401);

    const nonAdmin = await uploadRequest(baseUrl, PNG_BYTES, 'image/png', {
      authorization: 'Bearer user-token',
    });
    assert.equal(nonAdmin.status, 403);

    const outdated = await uploadRequest(baseUrl, PNG_BYTES, 'image/png', {
      'x-app-version-code': '4',
    });
    assert.equal(outdated.status, 426);
    assert.equal((await outdated.json()).code, 'ANDROID_UPDATE_REQUIRED');
    assert.equal(uploads.length, 0);
  });
});

test('upload route accepts a valid PNG, uses safe options, and removes temp files', async () => {
  await withUploadServer({}, async ({ baseUrl, uploadDir, uploads }) => {
    const response = await uploadRequest(baseUrl, PNG_BYTES, 'image/png');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      success: true,
      data: {
        url: 'https://res.cloudinary.com/demo/image/upload/safe-name.png',
        publicId: 'rameswaram-dry-fish/safe-name',
      },
    });
    assert.equal(uploads.length, 1);
    assert.deepEqual(uploads[0].uploadOptions, {
      folder: 'rameswaram-dry-fish',
      resource_type: 'image',
      use_filename: false,
      unique_filename: true,
      overwrite: false,
    });
    assert.deepEqual(fs.readdirSync(uploadDir), []);
  });
});

test('upload route rejects spoofed, unsupported, missing, and oversized images', async () => {
  await withUploadServer({ maxBytes: 16 }, async ({ baseUrl, uploadDir, uploads }) => {
    const spoofed = await uploadRequest(baseUrl, JPEG_BYTES, 'image/png');
    assert.equal(spoofed.status, 415);
    assert.equal((await spoofed.json()).code, 'UNSUPPORTED_IMAGE_TYPE');

    const unsupported = await uploadRequest(baseUrl, PNG_BYTES, 'text/plain');
    assert.equal(unsupported.status, 415);

    const missing = await uploadRequest(baseUrl, null, 'image/png');
    assert.equal(missing.status, 400);
    assert.equal((await missing.json()).code, 'IMAGE_REQUIRED');

    const oversized = await uploadRequest(baseUrl, Buffer.alloc(32, 1), 'image/png');
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).code, 'IMAGE_TOO_LARGE');

    assert.equal(uploads.length, 0);
    assert.deepEqual(fs.readdirSync(uploadDir), []);
  });
});

test('upload route rate limits repeated uploads before multer processes them', async () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    code: 'UPLOAD_RATE_LIMITED',
    message: 'Too many image uploads.',
  });
  await withUploadServer({ rateLimiter: limiter }, async ({ baseUrl, uploads }) => {
    const first = await uploadRequest(baseUrl, PNG_BYTES, 'image/png');
    assert.equal(first.status, 200);

    const second = await uploadRequest(baseUrl, PNG_BYTES, 'image/png');
    assert.equal(second.status, 429);
    assert.equal((await second.json()).code, 'UPLOAD_RATE_LIMITED');
    assert.equal(second.headers.get('retry-after'), '60');
    assert.equal(uploads.length, 1);
  });
});

test('image magic-byte detection recognizes JPEG, PNG, and WebP only', () => {
  assert.equal(detectImageMime(JPEG_BYTES), 'image/jpeg');
  assert.equal(detectImageMime(PNG_BYTES), 'image/png');
  assert.equal(detectImageMime(WEBP_BYTES), 'image/webp');
  assert.equal(detectImageMime(Buffer.from('not an image')), null);
  assert.equal(detectImageMime('not a buffer'), null);
});
