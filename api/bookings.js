const { createBooking } = require("../lib/booking");
const { getStore } = require("../lib/db");
const { sendJson, sendError, readJson } = require("../lib/http");
const { verifyUser } = require("../lib/auth");
const { verifyTurnstile } = require("../lib/turnstile");
const { checkRateLimit, clientIp } = require("../lib/ratelimit");

module.exports = async (req, res) => {
  try {
    if (req.method === "POST") {
      // Rate limit: 10 bookings per IP per 10 minutes (best-effort,
      // per-instance — see lib/ratelimit.js).
      const rl = checkRateLimit(`book:${clientIp(req)}`, 10, 10 * 60 * 1000);
      if (!rl.allowed) return sendJson(res, 429, { error: `Too many booking attempts — try again in ${rl.retryAfter}s` });
      const body = await readJson(req);
      // Turnstile: verified only when TURNSTILE_SECRET_KEY is set; when
      // it is absent the form works without it (see lib/turnstile.js).
      const ts = await verifyTurnstile(body.turnstile_token || null, clientIp(req));
      if (!ts.ok) return sendJson(res, 400, { error: ts.error });
      // Auth: when Supabase is configured, booking requires a signed-in
      // user and the booking is recorded under their user id. When it is
      // not configured, booking works as a guest booking (user_id null)
      // — local dev behaviour, see lib/auth.js.
      const user = await verifyUser(req);
      const result = await createBooking({ ...body, user_id: user.guest ? null : user.id });
      return sendJson(res, 201, result);
    }
    if (req.method === "GET") {
      // Admin view of bookings; kept behind the same admin check as admin routes.
      const { requireAdmin } = require("../lib/http");
      if (!requireAdmin(req, res)) return;
      return sendJson(res, 200, { bookings: await getStore().listBookings() });
    }
    return sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    sendError(res, err);
  }
};
