// End-to-end verification through the real code path:
// starts server.js on an ephemeral port (fresh JSON store), then checks
//  1. the menu page renders and contains Hair Cut + the anti-slop UI
//     markers (split hero, editorial price list, flat filter bar),
//  2. GET /api/services returns the verified Hair Cut price and the
//     owner-added Men Normal Cut (Rs.100, 20 mins),
//  3. a booking creates exactly 5 notification queue rows (confirmation,
//     reminder_24h, reminder_3h, reminder_1h, salon_alert) with the right
//     due times,
//  4. auth config reports unconfigured without keys, /api/auth user
//     endpoints 401 without a token, and security headers are present
//     on the page and the API,
//  4. an admin price edit changes the menu price on the next fetch,
//  5. the admin page uses a native <dialog> for deletes,
//  6. the stylesheet has no frosted glass, no soft shadows, no
//     floating-pill bar, and uses the bottle-green/brass palette.
// Usage: node scripts/verify.js   (exit 0 = all checks pass)
// The script deletes its own test data file afterwards.

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const dataFile = path.join(__dirname, "..", "data", "verify-db.json");
if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);

// Random port each run: a stale dev server left listening on a fixed port
// would answer verify's fetches with old state (e.g. the admin price edit
// from a previous run) while the freshly spawned server fails to bind —
// that is exactly how the Hair Cut check failed on 2026-12-07 while the
// seed data itself was correct.
const port = 34000 + Math.floor(Math.random() * 900);
const env = { ...process.env, PORT: String(port), DATA_FILE: dataFile };
const server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env, stdio: "pipe" });

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  server.kill();
  process.exit(1);
}
function check(cond, label) {
  if (!cond) fail(label);
  console.log(`ok: ${label}`);
}

(async () => {
  // Wait for the server to answer.
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); up = r.ok; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  if (!up) fail("server did not start");

  try {
    const homeRes = await fetch(`http://localhost:${port}/`);
    const home = await homeRes.text();
    check(home.includes("Berhampore Salon") && home.includes("Hair"), "menu page renders");
    // Security headers on the page and the API (Cloudflare layer:
    // Turnstile + headers + rate limiting — see README).
    const csp = homeRes.headers.get("content-security-policy") || "";
    check(csp.includes("frame-ancestors 'none'") && csp.includes("img-src 'self' data:"),
      "security headers present on the page (CSP with frame-ancestors none, img data:)");
    check(homeRes.headers.get("x-content-type-options") === "nosniff", "X-Content-Type-Options: nosniff on the page");
    // Auth UI is in the markup: sign-in bar, dialog, My bookings view.
    check(home.includes('id="authDialog"') && home.includes('id="signInBtn"') && home.includes('id="myBookingsView"') && home.includes('id="turnstileBooking"'),
      "auth UI present: sign-in dialog, My bookings view, Turnstile slot");
    check(home.includes("The chair is waiting.") && home.includes("filterbar") && home.includes("bookingView") && home.includes("pricelist"),
      "anti-slop UI present: split hero, flat filter bar, editorial price list, booking view");
    check(!home.includes("spa-strip") && !home.includes("next-pill"),
      "no spa strip or floating pill bar in the menu markup");
    const css = await (await fetch(`http://localhost:${port}/styles.css`)).text();
    check(css.includes("#143c32") && css.includes("#a8862f"), "bottle-green/brass palette in stylesheet");
    check(!css.includes("backdrop-filter") && !css.includes("box-shadow") && !css.includes("999px"),
      "no frosted glass, no soft shadows, no pill radii in stylesheet");
    check(css.includes(":focus-visible"), "visible focus styles present");
    const adminPage = await (await fetch(`http://localhost:${port}/admin.html`)).text();
    check(adminPage.includes("<dialog") && adminPage.includes("deleteDialog") && adminPage.includes("reminder-list"),
      "admin page uses native dialog for deletes and hairline reminder list");

    // Photos: embedded as base64 data URIs in public/images.js (the
    // GitHub push route is text-only, so the JPEG files cannot be pushed
    // and the live site would show broken images without this). Hero in
    // the split hero, one per service row. All four are originals, no
    // text or logos, optimised to 1200x800 JPEG quality 70.
    check(home.includes("/images.js") && home.includes('id="heroImg"') && home.includes('alt="Salon interior with bottle-green walls, brass mirrors and black barber chairs"'),
      "hero photo wired in with descriptive alt text");
    check(!home.includes("/images/hero.jpg") && !home.includes("/images/hair-cut.jpg"),
      "no /images/*.jpg paths left in the served page");
    const imagesJs = await (await fetch(`http://localhost:${port}/images.js`)).text();
    for (const key of ["hero", "hairCut", "hairSpa", "mensCut"]) {
      const m = imagesJs.match(new RegExp(`${key}: "data:image/jpeg;base64,([A-Za-z0-9+/=]+)"`));
      check(!!m, `data URI present for ${key}`);
      const buf = Buffer.from(m[1], "base64");
      check(buf.length > 20000 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
        `data URI for ${key} decodes to a valid JPEG (${buf.length} bytes)`);
    }
    const appJs = await (await fetch(`http://localhost:${port}/app.js`)).text();
    check(appJs.includes("IMAGES.hairCut") && appJs.includes("IMAGES.hairSpa") && appJs.includes("IMAGES.mensCut") && appJs.includes("IMAGES.hero")
      && appJs.includes("Stylist trimming a woman's long hair") && appJs.includes("Hair wash and spa treatment at the basin") && appJs.includes("Barber giving a man a clipper cut")
      && appJs.includes('alt="${esc(photo.alt)}"'),
      "service photos wired in app.js via IMAGES with descriptive alt text");
    for (const img of ["hero.jpg", "hair-cut.jpg", "hair-spa.jpg", "mens-cut.jpg"]) {
      check(fs.existsSync(path.join(__dirname, "..", "public", "images", img)), `original image still on disk: ${img}`);
    }

    // Auth + protection, without live keys: config reports unconfigured,
    // user endpoints 401 without a token, API carries security headers.
    const authCfg = await (await fetch(`http://localhost:${port}/api/auth?action=config`)).json();
    check(authCfg.configured === false && authCfg.googleEnabled === false,
      "auth config reports unconfigured without Supabase keys (no crash, guest booking mode)");
    const myBookingsRes = await fetch(`http://localhost:${port}/api/auth?action=bookings`);
    check(myBookingsRes.status === 401, "My bookings requires sign-in (401 without a token)");
    const svcRes = await fetch(`http://localhost:${port}/api/services?gender=WOMEN&category=Hair`);
    check((svcRes.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"),
      "security headers present on the API");

    const before = await svcRes.json();
    const hairCut = (before.services || []).find((s) => s.id === "hair-cut");
    check(hairCut && hairCut.price_min === 340 && hairCut.price_max === 1750, "Hair Cut seeded at Rs.340-1750 (verified price)");
    const men = await (await fetch(`http://localhost:${port}/api/services?gender=MEN`)).json();
    const normalCut = (men.services || []).find((s) => s.id === "normal-cut");
    check(normalCut && normalCut.price_min === 100 && normalCut.duration_min === 20 && normalCut.level === "Entry",
      "owner-added Normal Cut seeded: Men, Rs.100, 20 mins, Entry");
    check((before.services || []).some((s) => s.provenance === "unverified"), "unverified Hair Spa rows are labelled as unverified");
    check(!(before.services || []).some((s) => s.category === "Skin"), "Skin category starts empty (no invented prices)");

    const appointment = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const bookingRes = await fetch(`http://localhost:${port}/api/bookings`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service_id: "hair-cut", name: "Test Customer", phone: "test-phone-not-a-real-number", appointment_at: appointment }),
    });
    const booking = await bookingRes.json();
    check(bookingRes.status === 201, "booking created (201)");
    const kinds = (booking.notifications || []).map((n) => n.kind).sort();
    check(JSON.stringify(kinds) === JSON.stringify(["confirmation", "reminder_1h", "reminder_24h", "reminder_3h", "salon_alert"]),
      `booking queued 5 notifications: ${kinds.join(", ")}`);
    // Each reminder's due time is checked against the appointment (48h out).
    const apptMs = new Date(appointment).getTime();
    const dueOf = (kind) => {
      const n = (booking.notifications || []).find((x) => x.kind === kind);
      return n ? new Date(n.due_at).getTime() : null;
    };
    const within = (actual, expected) => actual != null && Math.abs(actual - expected) < 60 * 1000;
    check(within(dueOf("reminder_24h"), apptMs - 24 * 60 * 60 * 1000), "24-hour reminder due 24h before the appointment");
    check(within(dueOf("reminder_3h"), apptMs - 3 * 60 * 60 * 1000), "3-hour reminder due 3h before the appointment");
    check(within(dueOf("reminder_1h"), apptMs - 1 * 60 * 60 * 1000), "1-hour reminder due 1h before the appointment");
    check((booking.notifications || []).every((n) => n.status === "queued"),
      "no notification reported as sent with no provider configured (demo sends nothing)");

    const editRes = await fetch(`http://localhost:${port}/api/admin/services?id=hair-cut`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price_min: 350, price_max: 1800 }),
    });
    check(editRes.ok, "admin price edit accepted");
    const after = await (await fetch(`http://localhost:${port}/api/services?gender=WOMEN&category=Hair`)).json();
    const edited = (after.services || []).find((s) => s.id === "hair-cut");
    check(edited && edited.price_min === 350 && edited.price_max === 1800, "admin price edit changes the menu (350-1800)");
    console.log("ALL CHECKS PASSED");
  } finally {
    server.kill();
    if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
  process.exit(0);
})().catch((err) => fail(err.message));
