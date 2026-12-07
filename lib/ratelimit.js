// Simple per-IP rate limiting for booking + auth-sensitive writes.
//
// Serverless-safe in the only honest sense: the counters live in
// process memory, so each Vercel function instance has its own bucket.
// That still stops casual abuse and accidental double-submits, and it
// costs nothing — a shared store (Upstash/Redis) is the upgrade path
// if the salon ever needs a strict global limit. Documented in README.
//
// Usage: checkRateLimit(key, limit, windowMs) -> { allowed, retryAfter }
// key should include the client IP and the route, e.g. `book:1.2.3.4`.

const buckets = new Map();

function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  // Opportunistic cleanup so the map cannot grow without bound.
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { allowed: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfter: 0 };
}

function clientIp(req) {
  const forwarded = req.headers && (req.headers["x-forwarded-for"] || req.headers["X-Forwarded-For"]);
  if (forwarded) return String(forwarded).split(",")[0].trim();
  return (req.socket && req.socket.remoteAddress) || "unknown";
}

module.exports = { checkRateLimit, clientIp };
