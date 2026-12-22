'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { createRateLimiter } = require('../middleware/rate-limit');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = Object.freeze(new Set(['image/jpeg', 'image/png', 'image/webp']));

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function readFileHeader(filePath, bytes = 16) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function removeTempFile(filePath) {
  if (typeof filePath !== 'string' || filePath === '') return;
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      console.error('Upload cleanup error:', error && error.message ? error.message : 'unknown');
    }
  }
}

function createUploadRouter({
  authMiddleware,
  adminAuthMiddleware,
  clientPolicyMiddleware,
  cloudinary,
  uploadDir = '/tmp/uploads',
  maxBytes = MAX_UPLOAD_BYTES,
  rateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    code: 'UPLOAD_RATE_LIMITED',
    message: 'Too many image uploads. Please try again later.',
  }),
} = {}) {
  if (typeof authMiddleware !== 'function' || typeof adminAuthMiddleware !== 'function') {
    throw new TypeError('authMiddleware and adminAuthMiddleware are required');
  }
  if (!cloudinary || !cloudinary.uploader || typeof cloudinary.uploader.upload !== 'function') {
    throw new TypeError('cloudinary uploader is required');
  }

  fs.mkdirSync(uploadDir, { recursive: true });
  const upload = multer({
    dest: uploadDir,
    limits: {
      fileSize: maxBytes,
      files: 1,
      fields: 2,
      parts: 3,
    },
    fileFilter: (req, file, callback) => {
      const mime = String(file && file.mimetype ? file.mimetype : '').toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(mime)) {
        const error = new Error('UNSUPPORTED_IMAGE_TYPE');
        error.code = 'UNSUPPORTED_IMAGE_TYPE';
        return callback(error);
      }
      return callback(null, true);
    },
  });

  function uploadSingleImage(req, res, next) {
    upload.single('image')(req, res, (error) => {
      if (!error) return next();
      removeTempFile(req.file && req.file.path);
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            code: 'IMAGE_TOO_LARGE',
            message: `Image must be ${Math.floor(maxBytes / (1024 * 1024))} MB or smaller.`,
          });
        }
        return res.status(400).json({
          success: false,
          code: 'INVALID_UPLOAD',
          message: 'Invalid upload request.',
        });
      }
      if (error && error.code === 'UNSUPPORTED_IMAGE_TYPE') {
        return res.status(415).json({
          success: false,
          code: 'UNSUPPORTED_IMAGE_TYPE',
          message: 'Only JPEG, PNG, and WebP images are allowed.',
        });
      }
      return res.status(400).json({
        success: false,
        code: 'INVALID_UPLOAD',
        message: 'Invalid upload request.',
      });
    });
  }

  const router = express.Router();
  const guards = [];
  if (typeof clientPolicyMiddleware === 'function') guards.push(clientPolicyMiddleware);

  router.post(
    '/upload',
    authMiddleware,
    adminAuthMiddleware,
    ...guards,
    rateLimiter,
    uploadSingleImage,
    async (req, res) => {
      const filePath = req.file && req.file.path;
      try {
        if (!req.file || !filePath) {
          return res.status(400).json({
            success: false,
            code: 'IMAGE_REQUIRED',
            message: 'No image file provided.',
          });
        }

        const declaredMime = String(req.file.mimetype || '').toLowerCase();
        const actualMime = detectImageMime(await readFileHeader(filePath));
        if (!actualMime || actualMime !== declaredMime || !ALLOWED_IMAGE_TYPES.has(actualMime)) {
          return res.status(415).json({
            success: false,
            code: 'UNSUPPORTED_IMAGE_TYPE',
            message: 'Only JPEG, PNG, and WebP images are allowed.',
          });
        }

        const result = await cloudinary.uploader.upload(filePath, {
          folder: 'rameswaram-dry-fish',
          resource_type: 'image',
          use_filename: false,
          unique_filename: true,
          overwrite: false,
        });
        if (!result || typeof result.secure_url !== 'string' || !/^https:\/\//i.test(result.secure_url)) {
          throw new Error('Cloudinary returned an invalid URL');
        }

        const data = { url: result.secure_url };
        if (typeof result.public_id === 'string' && result.public_id !== '') {
          data.publicId = result.public_id;
        }
        return res.json({ success: true, data });
      } catch (error) {
        console.error('Upload error:', error && error.message ? error.message : 'unknown');
        return res.status(500).json({
          success: false,
          code: 'UPLOAD_FAILED',
          message: 'Image upload failed. Please try again.',
        });
      } finally {
        await removeTempFile(filePath);
      }
    }
  );

  return router;
}

module.exports = {
  ALLOWED_IMAGE_TYPES,
  MAX_UPLOAD_BYTES,
  createUploadRouter,
  detectImageMime,
  removeTempFile,
};
