const SESSION_COOKIE = "mtmm_session";
const SESSION_DAYS = 30;
const PASSWORD_ITERATIONS = 150000;

function json(data, status, headers) {
  const h = new Headers(headers || {});
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status: status || 200, headers: h });
}

function allowedOrigins(env) {
  const configured = [env.APP_ORIGIN || "https://mtmm.pages.dev"];
  if (env.ALLOWED_ORIGINS) configured.push(...env.ALLOWED_ORIGINS.split(",").map((v) => v.trim()).filter(Boolean));
  return new Set(configured);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = new Headers({ "Vary": "Origin" });
  if (origin && allowedOrigins(env).has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
  }
  return headers;
}

function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [key, value] of corsHeaders(request, env)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
}

async function passwordHash(password, saltText) {
  const salt = saltText ? Uint8Array.from(atob(saltText.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((saltText.length + 3) % 4)), (c) => c.charCodeAt(0)) : randomBytes(16);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256);
  return { salt: toBase64Url(salt), hash: toBase64Url(new Uint8Array(bits)) };
}

function normalizePhone(value) {
  return String(value || "").trim().replace(/[\s().-]/g, "");
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function constantTimeEqual(left, right) {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : "";
}

function sessionCookie(token) {
  return SESSION_COOKIE + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + (SESSION_DAYS * 86400);
}

function expiredCookie() {
  return SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}

async function createSession(env, userId, storeId) {
  const token = toBase64Url(randomBytes(32));
  const tokenHash = await sha256(token);
  const now = Date.now();
  const expires = now + SESSION_DAYS * 86400000;
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now).run();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, store_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(tokenHash, userId, storeId, expires, now, now).run();
  return token;
}

async function currentSession(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT u.id AS user_id, u.full_name, u.phone, u.email, u.gender, sm.role, s.id AS store_id, s.name AS store_name, s.location AS store_location FROM sessions se JOIN users u ON u.id = se.user_id JOIN store_members sm ON sm.user_id = u.id AND sm.store_id = se.store_id JOIN stores s ON s.id = se.store_id WHERE se.token_hash = ? AND se.expires_at > ? AND sm.status = 'active' AND s.status = 'active' LIMIT 1"
  ).bind(tokenHash, now).first();
  if (!row) return null;
  await env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").bind(now, tokenHash).run();
  return row;
}

function publicProfile(row) {
  return {
    authenticated: true,
    user: {
      id: row.user_id,
      fullName: row.full_name,
      phone: row.phone,
      email: row.email,
      gender: row.gender,
      role: row.role
    },
    store: {
      id: row.store_id,
      name: row.store_name,
      location: row.store_location
    }
  };
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const origin = request.headers.get("Origin");
  if (origin && !allowedOrigins(env).has(origin)) return json({ error: "This website is not allowed to use the MTMM API." }, 403);
  if (request.method === "OPTIONS") {
    const headers = corsHeaders(request, env);
    if (origin && !headers.has("Access-Control-Allow-Origin")) return json({ error: "Origin not allowed." }, 403);
    headers.set("Access-Control-Max-Age", "86400");
    return new Response(null, { status: 204, headers });
  }

  if (path === "/api/health" && request.method === "GET") {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return json({ ok: true, service: "MTMM API", database: "connected" });
  }

  if (path === "/api/register" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Please submit valid registration details." }, 400); }
    const storeName = String(body.storeName || "").trim();
    const location = String(body.location || "").trim();
    const fullName = String(body.chairName || "").trim();
    const phone = normalizePhone(body.chairPhone);
    const email = normalizeEmail(body.chairEmail);
    const gender = String(body.chairGender || "").toLowerCase();
    const password = String(body.password || "");
    if (storeName.length < 2 || storeName.length > 80 || location.length < 2 || location.length > 100) return json({ error: "Enter a valid store name and location." }, 400);
    if (fullName.length < 2 || fullName.length > 80) return json({ error: "Enter the chairperson's full name." }, 400);
    if (!/^\+?[0-9]{7,16}$/.test(phone)) return json({ error: "Enter a valid phone number, including the country code where possible." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return json({ error: "Enter a valid email address." }, 400);
    if (gender !== "male" && gender !== "female") return json({ error: "Select the chairperson's gender." }, 400);
    if (password.length < 8 || password.length > 128) return json({ error: "Use a password between 8 and 128 characters." }, 400);

    const userId = crypto.randomUUID();
    const storeId = crypto.randomUUID();
    const now = Date.now();
    const credentials = await passwordHash(password);
    const token = toBase64Url(randomBytes(32));
    const tokenHash = await sha256(token);
    const expires = now + SESSION_DAYS * 86400000;
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO stores (id, name, location, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)").bind(storeId, storeName, location, now, now),
        env.DB.prepare("INSERT INTO users (id, full_name, phone, email, gender, password_salt, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)").bind(userId, fullName, phone, email, gender, credentials.salt, credentials.hash, now, now),
        env.DB.prepare("INSERT INTO store_members (id, store_id, user_id, role, status, created_at) VALUES (?, ?, ?, 'chairperson', 'active', ?)").bind(crypto.randomUUID(), storeId, userId, now),
        env.DB.prepare("INSERT INTO sessions (token_hash, user_id, store_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)").bind(tokenHash, userId, storeId, expires, now, now)
      ]);
    } catch (error) {
      const message = String(error && error.message || "");
      if (/unique|constraint/i.test(message)) return json({ error: "That phone number or email address is already registered. Try logging in instead." }, 409);
      throw error;
    }
    return json({
      authenticated: true,
      user: { id: userId, fullName, phone, email, gender, role: "chairperson" },
      store: { id: storeId, name: storeName, location }
    }, 201, { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/api/login" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Please enter your login details." }, 400); }
    const identifierRaw = String(body.identifier || "").trim();
    const password = String(body.password || "");
    if (!identifierRaw || !password) return json({ error: "Enter your phone number or email and password." }, 400);
    const identifier = identifierRaw.includes("@") ? normalizeEmail(identifierRaw) : normalizePhone(identifierRaw);
    const identifierHash = await sha256(identifier);
    const now = Date.now();
    await env.DB.prepare("DELETE FROM auth_attempts WHERE attempted_at < ?").bind(now - 86400000).run();
    const attempts = await env.DB.prepare("SELECT COUNT(*) AS total FROM auth_attempts WHERE identifier_hash = ? AND attempted_at > ?").bind(identifierHash, now - 900000).first();
    if (Number(attempts && attempts.total || 0) >= 8) return json({ error: "Too many sign-in attempts. Please wait 15 minutes and try again." }, 429);
    await env.DB.prepare("INSERT INTO auth_attempts (identifier_hash, attempted_at) VALUES (?, ?)").bind(identifierHash, now).run();
    const user = await env.DB.prepare("SELECT id, full_name, phone, email, gender, password_salt, password_hash FROM users WHERE (email = ? OR phone = ?) AND status = 'active' LIMIT 1")
      .bind(identifier, identifier).first();
    if (!user) return json({ error: "The login details are incorrect." }, 401);
    const calculated = await passwordHash(password, user.password_salt);
    if (!constantTimeEqual(calculated.hash, user.password_hash)) return json({ error: "The login details are incorrect." }, 401);
    const membership = await env.DB.prepare("SELECT sm.store_id, sm.role FROM store_members sm JOIN stores s ON s.id = sm.store_id WHERE sm.user_id = ? AND sm.status = 'active' AND s.status = 'active' ORDER BY sm.created_at LIMIT 1")
      .bind(user.id).first();
    if (!membership) return json({ error: "This account is not linked to an active store." }, 403);
    await env.DB.prepare("DELETE FROM auth_attempts WHERE identifier_hash = ?").bind(identifierHash).run();
    const token = await createSession(env, user.id, membership.store_id);
    const profile = await env.DB.prepare("SELECT u.id AS user_id, u.full_name, u.phone, u.email, u.gender, sm.role, s.id AS store_id, s.name AS store_name, s.location AS store_location FROM users u JOIN store_members sm ON sm.user_id = u.id JOIN stores s ON s.id = sm.store_id WHERE u.id = ? AND s.id = ? AND sm.status = 'active' LIMIT 1")
      .bind(user.id, membership.store_id).first();
    return json(publicProfile(profile), 200, { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/api/me" && request.method === "GET") {
    const session = await currentSession(request, env);
    return json(session ? publicProfile(session) : { authenticated: false });
  }

  if (path === "/api/logout" && request.method === "POST") {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "Set-Cookie": expiredCookie() });
  }

  return json({ error: "MTMM API route not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return withCors(await handle(request, env), request, env);
    } catch (error) {
      console.error("MTMM API error:", error);
      return withCors(json({ error: "The MTMM service encountered an error. Please try again shortly." }, 500), request, env);
    }
  }
};
