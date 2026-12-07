// Shared helpers for Vercel serverless functions and the local server.
// Vercel passes (req, res); server.js adapts its own request to the same shape.

// Security headers on every response (API + static, via server.js and
// vercel.json for Vercel's static serving). CSP notes:
//  - img-src data: is needed because the photos are embedded base64
//    data URIs (public/images.js) — the push route is text-only.
//  - connect-src https: is deliberately broad: the Supabase project URL
//    is per-deployment and only known at runtime (env var), so the
//    frontend must be able to reach it over https.
//  - challenges.cloudflare.com is allowed for the Turnstile widget
//    (script + frame + verify call) even when Turnstile is not yet
//    configured — harmless when unused.
function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' https://challenges.cloudflare.com",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self' https:",
      "frame-src https://challenges.cloudflare.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  );
}

function sendJson(res, status, body) {
  res.statusCode = status;
  securityHeaders(res);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function sendError(res, err) {
  const status = err.status || 500;
  sendJson(res, status, { error: err.message || "Internal error" });
}

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

// Admin routes: if ADMIN_TOKEN is set, the caller must send it as
// x-admin-token. If it is NOT set (local dev only), admin is open and
// every admin response carries a warning — set it before going public.
function requireAdmin(req, res) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return { open: true };
  if (req.headers && req.headers["x-admin-token"] === token) return { open: false };
  sendJson(res, 401, { error: "Admin token required" });
  return null;
}

module.exports = { sendJson, sendError, readJson, requireAdmin, securityHeaders };
