// Cloudflare Turnstile verification (server side).
//
// The widget lives on the booking and sign-in forms (public/auth.js
// renders it when TURNSTILE_SITE_KEY is set). This file checks the
// token the browser sends, against Cloudflare's siteverify endpoint.
//
// When TURNSTILE_SECRET_KEY is NOT set, verification is skipped and the
// forms work exactly as before — Turnstile is an optional layer, not a
// hard dependency. The README says so plainly.

async function verifyTurnstile(token, remoteIp) {
  const secret = process.env.TURNSTILE_SECRET_KEY || "";
  if (!secret) return { ok: true, skipped: true };
  if (!token) return { ok: false, error: "Please complete the human check and try again" };
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  let res;
  try {
    res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch {
    return { ok: false, error: "Could not reach the Turnstile check — please try again" };
  }
  const data = await res.json().catch(() => ({}));
  if (data.success) return { ok: true, skipped: false };
  return { ok: false, error: "The human check did not pass — please try again" };
}

module.exports = { verifyTurnstile };
