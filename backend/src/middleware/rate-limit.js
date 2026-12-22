'use strict';

function createRateLimiter({
  windowMs = 60_000,
  max = 20,
  code = 'RATE_LIMITED',
  message = 'Too many requests. Please try again shortly.',
  keyGenerator,
  now = () => Date.now(),
} = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
    throw new TypeError('windowMs must be a positive integer');
  }
  if (!Number.isSafeInteger(max) || max <= 0) {
    throw new TypeError('max must be a positive integer');
  }

  const buckets = new Map();
  let nextPruneAt = now() + windowMs;

  function prune(currentTime) {
    if (currentTime < nextPruneAt && buckets.size < 10_000) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= currentTime) buckets.delete(key);
    }
    nextPruneAt = currentTime + windowMs;
  }

  return function rateLimiter(req, res, next) {
    const suppliedKey = typeof keyGenerator === 'function' ? keyGenerator(req) : null;
    const key = typeof suppliedKey === 'string' && suppliedKey !== ''
      ? suppliedKey
      : (req && req.user && typeof req.user.uid === 'string' ? req.user.uid : 'anonymous');
    const currentTime = now();
    prune(currentTime);

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= currentTime) {
      bucket = { count: 0, resetAt: currentTime + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - currentTime) / 1000));
      if (typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      return res.status(429).json({
        success: false,
        code,
        message,
        retryAfterSeconds,
      });
    }

    return next();
  };
}

module.exports = { createRateLimiter };
