// Supabase Auth (GoTrue) — server-side verification.
//
// The frontend talks to Supabase Auth directly (public REST endpoints,
// see public/auth.js) using the anon key, which is designed to be public.
// This file only VERIFIES a user's access token: it calls the Supabase
// /auth/v1/user endpoint with the token and returns the user (id, email).
//
// Auth is enforced ONLY when SUPABASE_URL + SUPABASE_ANON_KEY are set.
// When they are absent (local dev, or before the owner wires Supabase
// up), bookings fall back to the old guest behaviour (user_id null) and
// /api/auth/* endpoints that need a user return 401. That keeps local
// verification working without keys, and means the live site is NOT
// open to anonymous booking once Supabase is configured.
//
// No keys, tokens or secrets are ever stored here — env vars only.
// Google sign-in is a Supabase dashboard setting, not a code path: the
// frontend shows the Google button only when GOOGLE_SIGNIN_ENABLED=true
// is set after the Google provider is configured in Supabase
// (see README § "Sign-in").

function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const anonKey = process.env.SUPABASE_ANON_KEY || "";
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
    googleEnabled: process.env.GOOGLE_SIGNIN_ENABLED === "true",
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || "",
  };
}

function bearerToken(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
  const m = String(h).match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

// Returns { id, email } for a signed-in user, or { guest: true } when
// Supabase is not configured. Throws (err.status 401) when Supabase IS
// configured and the token is missing or invalid.
async function verifyUser(req) {
  const cfg = supabaseConfig();
  if (!cfg.configured) return { guest: true, id: null, email: null };
  const token = bearerToken(req);
  if (!token) {
    const err = new Error("Sign-in required — please sign in and try again");
    err.status = 401;
    throw err;
  }
  const res = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = new Error("Your sign-in has expired or is not valid — please sign in again");
    err.status = 401;
    throw err;
  }
  const user = await res.json();
  return { guest: false, id: user.id, email: user.email || null };
}

// Helper for routes that need a user: returns the user, or sends a 401
// JSON response and returns null.
async function requireUser(req, res) {
  try {
    return await verifyUser(req);
  } catch (err) {
    const { sendJson } = require("./http");
    sendJson(res, err.status || 401, { error: err.message });
    return null;
  }
}

module.exports = { supabaseConfig, verifyUser, requireUser, bearerToken };
