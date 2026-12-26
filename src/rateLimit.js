'use strict';

/**
 * Reusable in-memory sliding-window rate limiter (Express middleware).
 *
 * keyFn(req) returns the bucket key (e.g. req.ip, or req.user.id with an
 * IP fallback). Buckets are `${prefix}:${key}` -> [timestamps]; entries older
 * than windowMs are dropped on each check and empty buckets are deleted.
 * A lax unref'd timer periodically prunes expired buckets across all keys so
 * the Map cannot grow unbounded with unique IP/user keys. When the window is
 * exceeded the request gets 429 with { error: message }.
 */
function createRateLimiter({ max, windowMs, keyFn, prefix = 'rl', message }) {
  const buckets = new Map();
  const pruneIntervalMs = Math.max(Math.min(windowMs, 60 * 1000), 1000);
  let timer = null;

  function prune(now = Date.now()) {
    for (const [key, list] of buckets) {
      const kept = list.filter((t) => now - t < windowMs);
      if (kept.length === 0) buckets.delete(key);
      else buckets.set(key, kept);
    }
    if (buckets.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
    return buckets.size;
  }

  function ensureTimer() {
    if (timer) return;
    timer = setInterval(() => prune(), pruneIntervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function middleware(req, res, next) {
    const key = `${prefix}:${keyFn(req)}`;
    const now = Date.now();
    const existing = buckets.get(key);
    const list = existing ? existing.filter((t) => now - t < windowMs) : [];
    if (list.length >= max) {
      buckets.set(key, list);
      return res.status(429).json({ error: message || 'Rate limit exceeded' });
    }
    list.push(now);
    buckets.set(key, list);
    ensureTimer();
    next();
  }

  middleware.prune = prune;
  middleware.bucketCount = () => buckets.size;
  return middleware;
}

module.exports = { createRateLimiter };