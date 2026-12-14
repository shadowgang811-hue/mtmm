const SESSION_COOKIE = "__Host-mtmm_session";
const SESSION_DAYS = 30;
// Cloudflare Workers Web Crypto currently supports PBKDF2 up to 100,000 iterations.
const PASSWORD_ITERATIONS = 100000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.APP_ORIGIN;
  if (!origin || origin !== allowed) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function withCors(response, cors) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password, saltHex, iterations = PASSWORD_ITERATIONS) {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g), byte => parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, "0")).join("");
}

function newSalt() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

function sessionCookie(token, maxAge = SESSION_DAYS * 86400) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

async function readJson(request) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.toLowerCase().includes("application/json")) throw new Error("Send this request as JSON.");
  return await request.json();
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizePhone(value) {
  return String(value || "").replace(/[\s()-]/g, "");
}

async function createSession(env, userId, storeId) {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await env.DB.prepare(
    "INSERT INTO sessions (id, token_hash, user_id, store_id, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), tokenHash, userId, storeId, expiresAt).run();
  return token;
}

async function currentProfile(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(`
    SELECT u.id AS user_id, u.full_name, u.phone, u.email, u.gender, sm.role,
           s.id AS store_id, s.name AS store_name, s.location AS store_location,
           s.status AS store_status
    FROM sessions se
    JOIN users u ON u.id = se.user_id
    JOIN store_members sm ON sm.user_id = u.id AND sm.store_id = se.store_id
    JOIN stores s ON s.id = se.store_id
    WHERE se.token_hash = ? AND se.expires_at > ? AND u.status = 'active'
      AND sm.status = 'active'
    LIMIT 1
  `).bind(tokenHash, new Date().toISOString()).first();
  if (!row) return null;
  return {
    user: {
      id: row.user_id, fullName: row.full_name, phone: row.phone,
      email: row.email, gender: row.gender, role: row.role
    },
    store: { id: row.store_id, name: row.store_name, location: row.store_location, status: row.store_status }
  };
}

async function register(request, env) {
  const body = await readJson(request);
  const storeName = String(body.storeName || "").trim();
  const location = String(body.location || "").trim();
  const chairName = String(body.chairName || "").trim();
  const phone = normalizePhone(body.chairPhone);
  const email = normalizeEmail(body.chairEmail);
  const gender = String(body.chairGender || "").toLowerCase();
  const password = String(body.password || "");

  if (storeName.length < 2 || storeName.length > 120) return json({ error: "Enter a store name between 2 and 120 characters." }, 400);
  if (location.length < 2 || location.length > 180) return json({ error: "Enter a valid store location." }, 400);
  if (chairName.length < 2 || chairName.length > 120) return json({ error: "Enter the chairperson's full name." }, 400);
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return json({ error: "Enter a valid phone number, including country code if needed." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) return json({ error: "Enter a valid email address." }, 400);
  if (!["male", "female"].includes(gender)) return json({ error: "Select the chairperson's gender." }, 400);
  if (password.length < 8 || password.length > 128) return json({ error: "Use a password between 8 and 128 characters." }, 400);

  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE OR phone = ? LIMIT 1")
    .bind(email, phone).first();
  if (existing) return json({ error: "That email address or phone number already has an MTMM account. Please log in instead." }, 409);

  const storeId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const salt = newSalt();
  const passwordHash = await hashPassword(password, salt);
  const statements = [
    env.DB.prepare("INSERT INTO stores (id, name, location) VALUES (?, ?, ?)").bind(storeId, storeName, location),
    env.DB.prepare("INSERT INTO users (id, full_name, phone, email, gender, password_hash, password_salt, password_iterations) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(userId, chairName, phone, email, gender, passwordHash, salt, PASSWORD_ITERATIONS),
    env.DB.prepare("INSERT INTO store_members (id, store_id, user_id, role) VALUES (?, ?, ?, 'chairperson')")
      .bind(memberId, storeId, userId)
  ];
  try {
    await env.DB.batch(statements);
  } catch (error) {
    const message = String(error && error.message || "");
    if (/unique|constraint/i.test(message)) return json({ error: "That email address or phone number is already registered." }, 409);
    throw error;
  }
  const token = await createSession(env, userId, storeId);
  return json({
    user: { id: userId, fullName: chairName, phone, email, gender, role: "chairperson" },
    store: { id: storeId, name: storeName, location, status: "active" }
  }, 201, { "Set-Cookie": sessionCookie(token) });
}

async function login(request, env) {
  const body = await readJson(request);
  const identifier = String(body.identifier || "").trim();
  const password = String(body.password || "");
  if (!identifier || !password) return json({ error: "Enter your phone number or email address and password." }, 400);
  const normalizedEmail = normalizeEmail(identifier);
  const normalizedPhone = normalizePhone(identifier);
  const user = await env.DB.prepare(`
    SELECT u.id, u.full_name, u.phone, u.email, u.gender, u.password_hash,
           u.password_salt, u.password_iterations, u.status
    FROM users u
    WHERE (u.email = ? COLLATE NOCASE OR u.phone = ?) AND u.status = 'active'
    LIMIT 1
  `).bind(normalizedEmail, normalizedPhone).first();
  if (!user) return json({ error: "The login details are incorrect." }, 401);
  const candidate = await hashPassword(password, user.password_salt, user.password_iterations);
  if (candidate !== user.password_hash) return json({ error: "The login details are incorrect." }, 401);
  const membership = await env.DB.prepare(`
    SELECT s.id AS store_id, s.name AS store_name, s.location AS store_location, s.status AS store_status, sm.role
    FROM store_members sm JOIN stores s ON s.id = sm.store_id
    WHERE sm.user_id = ? AND sm.status = 'active' AND s.status = 'active'
    ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END
    LIMIT 1
  `).bind(user.id).first();
  if (!membership) return json({ error: "This account is not currently linked to an active store." }, 403);
  const token = await createSession(env, user.id, membership.store_id);
  return json({
    user: { id: user.id, fullName: user.full_name, phone: user.phone, email: user.email, gender: user.gender, role: membership.role },
    store: { id: membership.store_id, name: membership.store_name, location: membership.store_location, status: membership.store_status }
  }, 200, { "Set-Cookie": sessionCookie(token) });
}

async function logout(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json({ success: true }, 200, { "Set-Cookie": clearSessionCookie() });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") {
      if (!origin || origin !== env.APP_ORIGIN) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return withCors(json({ service: "MTMM API", status: "ok" }), cors);
    }
    if (origin && origin !== env.APP_ORIGIN) return json({ error: "Origin not allowed." }, 403);
    try {
      let response;
      if (url.pathname === "/register" && request.method === "POST") response = await register(request, env);
      else if (url.pathname === "/login" && request.method === "POST") response = await login(request, env);
      else if (url.pathname === "/logout" && request.method === "POST") response = await logout(request, env);
      else if (url.pathname === "/me" && request.method === "GET") {
        const profile = await currentProfile(request, env);
        response = profile ? json({ authenticated: true, ...profile }) : json({ authenticated: false }, 401);
      } else response = json({ error: "Route not found." }, 404);
      return withCors(response, cors);
    } catch (error) {
      console.error("MTMM API error details:", { name: error?.name || "Error", message: error?.message || String(error), stack: error?.stack || "" });
      return withCors(json({ error: "The MTMM service encountered a server error. Please try again." }, 500), cors);
    }
  }
};
