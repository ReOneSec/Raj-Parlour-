// Customer sign-in — Supabase Auth (GoTrue) REST, plain fetch, no SDK.
//
// Flow: the browser talks to Supabase Auth directly with the public anon
// key (safe to expose — it is designed for the frontend). Sign-up and
// sign-in return an access token, stored in localStorage; every booking
// then sends that token as a Bearer token and the server records the
// booking under the user's Supabase id (see lib/auth.js).
//
// Email verification is OFF by design (the owner's choice): sign-up
// signs the user straight in. That needs the Supabase dashboard setting
// Auth → Providers → Email → "Confirm email" OFF — see README. If it is
// left ON, sign-up succeeds but returns no session, and this code says
// so plainly instead of silently failing.
//
// Google sign-in: the button redirects to Supabase's /authorize endpoint
// and Supabase returns the tokens in the URL hash; this file reads them
// on load. The button is shown only when GOOGLE_SIGNIN_ENABLED=true is
// set in the server env (after the Google provider is configured in
// Supabase) — otherwise it shows "not set up yet" instead of crashing.
//
// When Supabase is not configured at all, this file hides the auth UI
// and booking works as a guest booking (local dev behaviour).

const SalonAuth = (() => {
  const SESSION_KEY = "rajparlour.session.v1";
  let config = { configured: false, googleEnabled: false, turnstileSiteKey: null };
  let session = null;
  let turnstileWidgets = {};

  function loadSession() {
    try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { session = null; }
    if (session && session.expires_at && Date.now() / 1000 > session.expires_at - 60) session = null;
  }
  function saveSession(s) {
    session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  }
  function authHeaders(extra) {
    const h = { ...(extra || {}) };
    if (session && session.access_token) h.Authorization = `Bearer ${session.access_token}`;
    return h;
  }
  function isSignedIn() { return Boolean(session && session.access_token); }
  function userEmail() { return session && session.user ? session.user.email : null; }

  async function supabaseCall(path, body, extraHeaders) {
    const res = await fetch(`${config.supabaseUrl}${path}`, {
      method: "POST",
      headers: { apikey: config.supabaseAnonKey, "Content-Type": "application/json", ...(extraHeaders || {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.msg || data.message || data.error_description || `Sign-in failed (HTTP ${res.status})`);
    return data;
  }

  async function signUp(email, password) {
    const data = await supabaseCall("/auth/v1/signup", { email, password });
    if (data.access_token) saveSession({ access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : null, user: data.user });
    else throw new Error("Account created, but no session came back — email confirmation is probably still ON in Supabase (Auth → Providers → Email → Confirm email OFF), so sign-in cannot complete yet.");
  }
  async function signIn(email, password) {
    const data = await supabaseCall("/auth/v1/token?grant_type=password", { email, password });
    saveSession({ access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : null, user: data.user });
  }
  async function signOut() {
    if (session && session.access_token) {
      try { await supabaseCall("/auth/v1/logout", {}, { Authorization: `Bearer ${session.access_token}` }); } catch { /* sign out locally anyway */ }
    }
    saveSession(null);
  }
  async function refreshSession() {
    if (!session || !session.refresh_token) return false;
    try {
      const data = await supabaseCall("/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token });
      saveSession({ access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : null, user: data.user });
      return true;
    } catch { saveSession(null); return false; }
  }

  function googleSignIn() {
    if (!config.googleEnabled) return;
    const redirect = `${location.origin}/`;
    location.href = `${config.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirect)}`;
  }

  // Supabase returns tokens in the URL hash after Google sign-in.
  function handleHashCallback() {
    if (!location.hash) return false;
    const params = new URLSearchParams(location.hash.slice(1));
    const accessToken = params.get("access_token");
    if (!accessToken) return false;
    saveSession({
      access_token: accessToken,
      refresh_token: params.get("refresh_token"),
      expires_at: params.get("expires_in") ? Math.floor(Date.now() / 1000) + Number(params.get("expires_in")) : null,
      user: null,
    });
    history.replaceState(null, "", location.pathname + location.search);
    // Fetch the user profile to fill in the email.
    fetch(`${config.supabaseUrl}/auth/v1/user`, { headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}` } })
      .then((r) => r.json()).then((u) => { if (u && u.email) saveSession({ ...session, user: u }); renderAuthBar(); })
      .catch(() => {});
    return true;
  }

  // ---- Turnstile (Cloudflare) -----------------------------------------
  // Renders one widget per container when a site key is configured.
  // When it is not configured, forms work without it.
  function loadTurnstile() {
    if (!config.turnstileSiteKey) return;
    if (window.turnstile) { renderTurnstile(); return; }
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    s.onload = renderTurnstile;
    document.head.appendChild(s);
  }
  function renderTurnstile() {
    if (!window.turnstile || !config.turnstileSiteKey) return;
    for (const id of ["turnstileBooking", "turnstileAuth"]) {
      const el = document.getElementById(id);
      if (el && !turnstileWidgets[id]) {
        turnstileWidgets[id] = window.turnstile.render(el, { sitekey: config.turnstileSiteKey });
      }
    }
  }
  function turnstileToken(which) {
    if (!config.turnstileSiteKey || !window.turnstile) return null;
    const id = turnstileWidgets[which];
    if (id === undefined) return null;
    try { return window.turnstile.getResponse(id) || null; } catch { return null; }
  }

  // ---- UI ---------------------------------------------------------------
  function renderAuthBar() {
    const bar = document.getElementById("authBar");
    if (!bar) return;
    if (!config.configured) { bar.hidden = true; return; }
    bar.hidden = false;
    const signedIn = isSignedIn();
    document.getElementById("authSignedIn").hidden = !signedIn;
    document.getElementById("authSignedOut").hidden = signedIn;
    if (signedIn) document.getElementById("authEmail").textContent = userEmail() || "Signed in";
    const googleBtn = document.getElementById("googleBtn");
    const googleNote = document.getElementById("googleNote");
    if (googleBtn) googleBtn.disabled = !config.googleEnabled;
    if (googleNote) googleNote.hidden = config.googleEnabled;
  }

  async function init() {
    try {
      const res = await fetch("/api/auth?action=config");
      config = await res.json();
    } catch { config = { configured: false }; }
    loadSession();
    handleHashCallback();
    loadSession();
    renderAuthBar();
    loadTurnstile();
    const dlg = document.getElementById("authDialog");
    if (dlg) {
      document.getElementById("signInBtn").addEventListener("click", () => { renderAuthBar(); dlg.showModal(); });
      document.getElementById("authCloseBtn").addEventListener("click", () => dlg.close());
      document.getElementById("googleBtn").addEventListener("click", googleSignIn);
      document.getElementById("signOutBtn").addEventListener("click", async () => { await signOut(); renderAuthBar(); if (window.SalonApp) window.SalonApp.onAuthChanged(); });
      document.getElementById("authForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const err = document.getElementById("authError");
        err.textContent = "";
        const email = document.getElementById("authEmailInput").value.trim();
        const password = document.getElementById("authPasswordInput").value;
        const mode = document.querySelector('input[name="authMode"]:checked').value;
        try {
          if (mode === "signup") await signUp(email, password);
          else await signIn(email, password);
          dlg.close();
          renderAuthBar();
          if (window.SalonApp) window.SalonApp.onAuthChanged();
        } catch (ex) { err.textContent = ex.message || "Sign-in failed"; }
      });
    }
    return config;
  }

  return { init, isSignedIn, userEmail, authHeaders, signOut, googleSignIn, turnstileToken, get config() { return config; }, renderAuthBar, refreshSession };
})();
