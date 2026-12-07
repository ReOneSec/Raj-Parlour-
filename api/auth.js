// Customer auth API — Supabase Auth (GoTrue) is the authority; this
// file only exposes safe public config and the signed-in user's own
// bookings. It never sees a password: sign-up / sign-in happen in the
// browser against Supabase directly (public/auth.js), and the browser
// then sends the resulting access token as a Bearer token.
//
// Single endpoint with ?action= (one file maps to one Vercel route):
//   GET  /api/auth?action=config     — public config the frontend needs
//   GET  /api/auth?action=me         — the signed-in user (401 if not)
//   GET  /api/auth?action=bookings   — the signed-in user's bookings
//   POST /api/auth?action=cancel     — cancel one of the user's own bookings
//
// When Supabase is not configured, config reports configured:false and
// the user endpoints return 401 (sign-in unavailable); booking itself
// still works as a guest booking — see lib/auth.js.

const { getStore } = require("../lib/db");
const { supabaseConfig, requireUser } = require("../lib/auth");
const { sendJson, sendError, readJson } = require("../lib/http");
const { checkRateLimit, clientIp } = require("../lib/ratelimit");

module.exports = async (req, res) => {
  try {
    const action = (req.query && req.query.action) || "";
    const cfg = supabaseConfig();

    if (req.method === "GET" && action === "config") {
      return sendJson(res, 200, {
        configured: cfg.configured,
        supabaseUrl: cfg.configured ? cfg.url : null,
        supabaseAnonKey: cfg.configured ? cfg.anonKey : null,
        googleEnabled: cfg.configured && cfg.googleEnabled,
        turnstileSiteKey: cfg.turnstileSiteKey || null,
      });
    }

    if (req.method === "GET" && action === "me") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (user.guest) return sendJson(res, 401, { error: "Sign-in is not set up yet — the salon has not connected Supabase Auth" });
      return sendJson(res, 200, { user: { id: user.id, email: user.email } });
    }

    if (req.method === "GET" && action === "bookings") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (user.guest) return sendJson(res, 401, { error: "Sign-in is not set up yet — the salon has not connected Supabase Auth" });
      const store = getStore();
      const bookings = await store.listBookingsForUser(user.id);
      // Attach the service name so the page need not fetch each one.
      const out = [];
      for (const b of bookings) {
        const service = await store.getService(b.service_id);
        out.push({ ...b, service_name: service ? service.name : b.service_id });
      }
      return sendJson(res, 200, { bookings: out });
    }

    if (req.method === "POST" && action === "cancel") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (user.guest) return sendJson(res, 401, { error: "Sign-in is not set up yet — the salon has not connected Supabase Auth" });
      const rl = checkRateLimit(`cancel:${clientIp(req)}`, 10, 10 * 60 * 1000);
      if (!rl.allowed) return sendJson(res, 429, { error: `Too many cancellations — try again in ${rl.retryAfter}s` });
      const body = await readJson(req);
      const bookingId = body.booking_id;
      if (!bookingId) return sendJson(res, 400, { error: "booking_id is required" });
      const store = getStore();
      const mine = (await store.listBookingsForUser(user.id)).find((b) => b.id === bookingId);
      if (!mine) return sendJson(res, 404, { error: "Booking not found for this account" });
      if (mine.status === "cancelled") return sendJson(res, 200, { booking: mine });
      const updated = await store.updateBookingStatus(bookingId, "cancelled");
      return sendJson(res, 200, { booking: updated });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendError(res, err);
  }
};
