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
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
}

function withCors(response, cors) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function sha256(value) {
  const input = value instanceof Uint8Array ? value : new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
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

async function currentProfile(request, env) {
  // Firebase ID tokens are the only authentication credentials. D1 stores
  // business profiles and role relationships, never login sessions.
  const identity = await firebaseIdentity(request, env);
  if (!identity || !identity.email) return null;
  const user = await env.DB.prepare(`
    SELECT id, full_name, phone, email, gender, firebase_uid, status
    FROM users
    WHERE (firebase_uid = ? OR email = ? COLLATE NOCASE) AND status = 'active'
    LIMIT 1
  `).bind(identity.uid, identity.email).first();
  if (!user || (user.firebase_uid && user.firebase_uid !== identity.uid)) return null;
  if (!user.firebase_uid) {
    await env.DB.prepare("UPDATE users SET firebase_uid = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND firebase_uid IS NULL")
      .bind(identity.uid, user.id).run();
  }
  const membership = await env.DB.prepare(`
    SELECT s.id AS store_id, s.name AS store_name, s.location AS store_location,
           s.status AS store_status, sm.role
    FROM store_members sm JOIN stores s ON s.id = sm.store_id
    WHERE sm.user_id = ? AND sm.status = 'active' AND s.status = 'active'
    ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END
    LIMIT 1
  `).bind(user.id).first();
  if (!membership) return null;
  return {
    user: {
      id: user.id, fullName: user.full_name, phone: user.phone,
      email: user.email, gender: user.gender, role: membership.role
    },
    store: {
      id: membership.store_id, name: membership.store_name,
      location: membership.store_location, status: membership.store_status
    }
  };
}


function awsEncode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

async function hmacSha256(key, message, raw = false) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message)));
  return raw ? signature : Array.from(signature, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function b2ObjectRequest(env, method, objectKey, bodyBytes, contentType) {
  if (!env.B2_KEY_ID || !env.B2_APPLICATION_KEY || !env.B2_BUCKET_NAME || !env.B2_ENDPOINT || !env.B2_REGION) {
    throw new Error("Backblaze storage configuration is incomplete.");
  }
  const endpoint = new URL(env.B2_ENDPOINT.startsWith("https://") ? env.B2_ENDPOINT : "https://" + env.B2_ENDPOINT);
  const encodedKey = objectKey.split("/").map(awsEncode).join("/");
  const url = new URL(endpoint.origin + "/" + awsEncode(env.B2_BUCKET_NAME) + "/" + encodedKey);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256(bodyBytes || "");
  const headers = new Headers({
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  });
  if (method === "PUT") headers.set("Content-Type", contentType || "application/octet-stream");
  const signedHeaders = method === "PUT"
    ? "content-type;host;x-amz-content-sha256;x-amz-date"
    : "host;x-amz-content-sha256;x-amz-date";
  const canonicalHeaders = method === "PUT"
    ? "content-type:" + headers.get("Content-Type").trim() + "\n" +
      "host:" + url.host + "\n" +
      "x-amz-content-sha256:" + payloadHash + "\n" +
      "x-amz-date:" + amzDate + "\n"
    : "host:" + url.host + "\n" +
      "x-amz-content-sha256:" + payloadHash + "\n" +
      "x-amz-date:" + amzDate + "\n";
  const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = dateStamp + "/" + env.B2_REGION + "/s3/aws4_request";
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonicalRequest)].join("\n");
  const dateKey = await hmacSha256(new TextEncoder().encode("AWS4" + env.B2_APPLICATION_KEY), dateStamp, true);
  const regionKey = await hmacSha256(dateKey, env.B2_REGION, true);
  const serviceKey = await hmacSha256(regionKey, "s3", true);
  const signingKey = await hmacSha256(serviceKey, "aws4_request", true);
  const signature = await hmacSha256(signingKey, stringToSign);
  headers.set("Authorization", "AWS4-HMAC-SHA256 Credential=" + env.B2_KEY_ID + "/" + scope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature);
  const response = await fetch(url.toString(), { method, headers, body: method === "PUT" ? bodyBytes : undefined });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error("Backblaze " + method + " failed (" + response.status + "): " + detail);
  }
  return response;
}

function dataUrlBytes(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) throw new Error("Choose a valid JPEG, PNG or WebP image.");
  const binary = atob(match[2]);
  if (binary.length > 5 * 1024 * 1024) throw new Error("Please use an image smaller than 5 MB.");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, contentType: match[1], extension: match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg" };
}

async function mediaUpload(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile) return json({ error: "Please sign in before uploading photos." }, 401);
  const body = await readJson(request);
  const kind = String(body.kind || "");
  if (!["store", "chair"].includes(kind)) return json({ error: "Unsupported photo type." }, 400);
  const { bytes, contentType, extension } = dataUrlBytes(body.dataUrl);
  const ownerId = kind === "store" ? profile.store.id : profile.user.id;
  const objectKey = (kind === "store" ? "stores/" : "users/") + ownerId + "/" + kind + "." + extension;
  await b2ObjectRequest(env, "PUT", objectKey, bytes, contentType);
  return json({ success: true, kind }, 201);
}

async function mediaGet(request, env, kind) {
  const profile = await currentProfile(request, env);
  if (!profile) return json({ error: "Please sign in to view this photo." }, 401);
  if (!["store", "chair"].includes(kind)) return json({ error: "Photo not found." }, 404);
  const ownerId = kind === "store" ? profile.store.id : profile.user.id;
  const extensions = ["jpg", "png", "webp"];
  for (const extension of extensions) {
    const objectKey = (kind === "store" ? "stores/" : "users/") + ownerId + "/" + kind + "." + extension;
    try {
      const response = await b2ObjectRequest(env, "GET", objectKey);
      return new Response(response.body, {
        status: 200,
        headers: {
          "Content-Type": response.headers.get("Content-Type") || "image/jpeg",
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff"
        }
      });
    } catch (error) {
      if (!String(error?.message || "").includes("(404)")) throw error;
    }
  }
  return json({ error: "No saved photo yet." }, 404);
}

async function firebaseIdentity(request, env) {
  if (!env.FIREBASE_API_KEY) throw new Error("Firebase API key is not configured on the MTMM Worker.");
  const authorization = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) return null;
  const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: match[1] })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(result.users) || !result.users[0]?.localId) return null;
  const user = result.users[0];
  return { uid: user.localId, email: normalizeEmail(user.email), emailVerified: user.emailVerified === true, displayName: String(user.displayName || "") };
}

async function register(request, env) {
  const identity = await firebaseIdentity(request, env);
  if (!identity) return json({ error: "Please sign in with Firebase before creating your MTMM store." }, 401);
  if (!identity.email) return json({ error: "Your Firebase account must have an email address." }, 400);
  const body = await readJson(request);
  const storeName = String(body.storeName || "").trim();
  const location = String(body.location || "").trim();
  const chairName = String(body.chairName || "").trim();
  const phone = normalizePhone(body.chairPhone);
  const email = identity.email;
  const gender = String(body.chairGender || "").toLowerCase();

  if (storeName.length < 2 || storeName.length > 120) return json({ error: "Enter a store name between 2 and 120 characters." }, 400);
  if (location.length < 2 || location.length > 180) return json({ error: "Enter a valid store location." }, 400);
  if (chairName.length < 2 || chairName.length > 120) return json({ error: "Enter the chairperson's full name." }, 400);
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return json({ error: "Enter a valid phone number, including country code if needed." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) return json({ error: "Your Firebase account must have a valid email address." }, 400);
  if (!["male", "female"].includes(gender)) return json({ error: "Select the chairperson's gender." }, 400);
  if (body.chairEmail && normalizeEmail(body.chairEmail) !== email) return json({ error: "The chairperson email must match the signed-in Firebase account." }, 400);

  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE OR phone = ? OR firebase_uid = ? LIMIT 1")
    .bind(email, phone, identity.uid).first();
  if (existing) return json({ error: "This email address or phone number already has an MTMM account. Please log in instead." }, 409);

  const storeId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const statements = [
    env.DB.prepare("INSERT INTO stores (id, name, location) VALUES (?, ?, ?)").bind(storeId, storeName, location),
    env.DB.prepare("INSERT INTO users (id, full_name, phone, email, gender, firebase_uid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(userId, chairName, phone, email, gender, identity.uid),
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
  return json({
    user: { id: userId, fullName: chairName, phone, email, gender, role: "chairperson" },
    store: { id: storeId, name: storeName, location, status: "active" }
  }, 201);
}

async function requireMemberIdentity(request, env) {
  const identity = await firebaseIdentity(request, env);
  if (!identity || !identity.email) return { error: json({ error: "Sign in with a verified email address first." }, 401) };
  return { identity };
}

async function memberInvite(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only this store's chairperson can invite members." }, 403);
  const body = await readJson(request);
  const name = String(body.name || "").trim();
  const phone = normalizePhone(body.phone);
  const email = normalizeEmail(body.email);
  const gender = String(body.gender || "").toLowerCase();
  const role = String(body.role || "");
  const position = String(body.position || "").trim();
  if (name.length < 2 || name.length > 80) return json({ error: "Enter a valid full name." }, 400);
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return json({ error: "Enter a valid phone number." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) return json({ error: "Enter a valid email address." }, 400);
  if (!["male","female"].includes(gender)) return json({ error: "Select the member's gender." }, 400);
  if (!["committee_member","trader"].includes(role)) return json({ error: "Choose a valid member role." }, 400);
  if (role === "committee_member" && (!position || position.length > 60)) return json({ error: "Enter the committee position." }, 400);
  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE OR phone = ? LIMIT 1").bind(email, phone).first();
  if (existing) return json({ error: "That email or phone number is already registered to an MTMM account." }, 409);
  const duplicate = await env.DB.prepare("SELECT id FROM member_invitations WHERE email = ? COLLATE NOCASE AND status = 'invited' LIMIT 1").bind(email).first();
  if (duplicate) return json({ error: "An active invitation already exists for this email." }, 409);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO member_invitations (id, store_id, full_name, phone, email, gender, role, position, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'invited')`).bind(id, profile.store.id, name, phone, email, gender, role, position || null).run();
  return json({ member: { id, name, phone, email, gender, role, position, status: "invited", online: false } }, 201);
}

async function memberPasswordReady(request, env) {
  const auth = await requireMemberIdentity(request, env);
  if (auth.error) return auth.error;
  const { identity } = auth;
  const result = await env.DB.prepare(`UPDATE member_invitations SET password_ready = 1
    WHERE email = ? COLLATE NOCASE AND status = 'invited'`).bind(identity.email).run();
  return json({ saved: Number(result.meta?.changes || 0) > 0 }, 200);
}

async function memberPasswordStatus(url, env) {
  const email = normalizeEmail(url.searchParams.get("email"));
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || email.length > 190) {
    return json({ invited: false, passwordReady: false }, 200);
  }
  const invitation = await env.DB.prepare(`SELECT password_ready FROM member_invitations
    WHERE email = ? COLLATE NOCASE AND status = 'invited' LIMIT 1`).bind(email).first();
  return json({
    invited: Boolean(invitation),
    passwordReady: Boolean(invitation && Number(invitation.password_ready) === 1)
  }, 200);
}

async function memberClaim(request, env) {
  const auth = await requireMemberIdentity(request, env);
  if (auth.error) return auth.error;
  const { identity } = auth;
  const invitation = await env.DB.prepare(`SELECT id, store_id, full_name, phone, email, gender, role, position
    FROM member_invitations WHERE email = ? COLLATE NOCASE AND status = 'invited' LIMIT 1`).bind(identity.email).first();
  if (!invitation) return json({ claimed: false }, 200);
  if (!identity.emailVerified) return json({ error: "Verify your email from the Firebase verification message, then sign in again to accept your MTMM invitation." }, 403);
  const existingByEmail = await env.DB.prepare("SELECT id, firebase_uid FROM users WHERE email = ? COLLATE NOCASE LIMIT 1").bind(identity.email).first();
  const existingByPhone = await env.DB.prepare("SELECT id FROM users WHERE phone = ? LIMIT 1").bind(invitation.phone).first();
  if (existingByPhone && (!existingByEmail || existingByPhone.id !== existingByEmail.id)) return json({ error: "This phone number is already linked to a different MTMM account. Please contact the chairperson." }, 409);
  if (existingByEmail?.firebase_uid && existingByEmail.firebase_uid !== identity.uid) return json({ error: "This invitation is already linked to another Firebase account." }, 409);
  const existing = existingByEmail;
  const userId = existing?.id || crypto.randomUUID();
  try {
    if (existing) {
      await env.DB.prepare("UPDATE users SET firebase_uid = ?, full_name = ?, phone = ?, gender = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND (firebase_uid IS NULL OR firebase_uid = ?)")
        .bind(identity.uid, invitation.full_name, invitation.phone, invitation.gender, userId, identity.uid).run();
    } else {
      await env.DB.prepare("INSERT INTO users (id, full_name, phone, email, gender, firebase_uid) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(userId, invitation.full_name, invitation.phone, invitation.email, invitation.gender, identity.uid).run();
    }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO store_members (id, store_id, user_id, role, status, last_seen_at) VALUES (?, ?, ?, ?, 'active', strftime('%Y-%m-%dT%H:%M:%fZ','now'))")
        .bind(crypto.randomUUID(), invitation.store_id, userId, invitation.role),
      env.DB.prepare("UPDATE member_invitations SET status = 'accepted', firebase_uid = ?, accepted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND status = 'invited'")
        .bind(identity.uid, invitation.id)
    ]);
  } catch (error) {
    if (/unique|constraint/i.test(String(error?.message || ""))) return json({ error: "This email or phone is already linked to another MTMM account." }, 409);
    throw error;
  }
  return json({ claimed: true, role: invitation.role }, 200);
}

async function memberList(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only the chairperson can view this store's member list." }, 403);
  const { results = [] } = await env.DB.prepare(`SELECT mi.id, mi.full_name AS name, mi.phone, mi.email, mi.gender,
      mi.role, mi.position, mi.status, sm.last_seen_at
    FROM member_invitations mi
    LEFT JOIN users u ON u.email = mi.email COLLATE NOCASE
    LEFT JOIN store_members sm ON sm.store_id = mi.store_id AND sm.user_id = u.id
    WHERE mi.store_id = ? AND mi.status IN ('invited','accepted')
    ORDER BY mi.created_at DESC`).bind(profile.store.id).all();
  const now = Date.now();
  return json({ members: results.map((m) => ({ ...m, online: m.status === "accepted" && m.last_seen_at && now - Date.parse(m.last_seen_at) < 120000 })) });
}

async function memberPresence(request, env) {
  const auth = await requireMemberIdentity(request, env);
  if (auth.error) return auth.error;
  const { identity } = auth;
  const user = await env.DB.prepare("SELECT id FROM users WHERE firebase_uid = ? AND status = 'active'").bind(identity.uid).first();
  if (!user) return json({ success: false }, 200);
  await env.DB.prepare("UPDATE store_members SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ? AND status = 'active'").bind(user.id).run();
  return json({ success: true });
}

async function login(request, env) {
  const identity = await firebaseIdentity(request, env);
  if (!identity) return json({ error: "Your Firebase sign-in could not be verified. Please sign in again." }, 401);
  if (!identity.email) return json({ error: "Your Firebase account must have an email address." }, 400);
  const user = await env.DB.prepare(`
    SELECT u.id, u.full_name, u.phone, u.email, u.gender, u.firebase_uid, u.status
    FROM users u
    WHERE (u.firebase_uid = ? OR u.email = ? COLLATE NOCASE) AND u.status = 'active'
    LIMIT 1
  `).bind(identity.uid, identity.email).first();
  if (!user) return json({ error: "Your Firebase account is valid, but no MTMM store profile is linked to this email. Create your store account first." }, 404);
  if (user.firebase_uid && user.firebase_uid !== identity.uid) return json({ error: "This MTMM profile is linked to a different Firebase account." }, 409);
  if (!user.firebase_uid) {
    await env.DB.prepare("UPDATE users SET firebase_uid = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND firebase_uid IS NULL")
      .bind(identity.uid, user.id).run();
  }
  const membership = await env.DB.prepare(`
    SELECT s.id AS store_id, s.name AS store_name, s.location AS store_location, s.status AS store_status, sm.role
    FROM store_members sm JOIN stores s ON s.id = sm.store_id
    WHERE sm.user_id = ? AND sm.status = 'active' AND s.status = 'active'
    ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END
    LIMIT 1
  `).bind(user.id).first();
  if (!membership) return json({ error: "This account is not currently linked to an active store." }, 403);
  return json({
    user: { id: user.id, fullName: user.full_name, phone: user.phone, email: user.email, gender: user.gender, role: membership.role },
    store: { id: membership.store_id, name: membership.store_name, location: membership.store_location, status: membership.store_status }
  }, 200);
}

async function deleteChairpersonAccount(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const tokenMatch = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!tokenMatch) return json({ error: "Sign in again before deleting this account." }, 401);
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only the store chairperson can delete this account." }, 403);
  const body = await readJson(request);
  if (body.confirm !== true) return json({ error: "Account deletion was not confirmed." }, 400);

  const firebaseResponse = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:delete?key=" + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: tokenMatch[1] })
  });
  if (!firebaseResponse.ok) {
    const failure = await firebaseResponse.json().catch(() => ({}));
    const code = String(failure.error?.message || "");
    if (code.includes("TOKEN_EXPIRED") || code.includes("CREDENTIAL_TOO_OLD_LOGIN_AGAIN")) {
      return json({ error: "For security, please sign out, sign in again, and repeat account deletion." }, 401);
    }
    return json({ error: "Firebase could not securely delete this sign-in. No MTMM database records were removed." }, 502);
  }

  await env.DB.batch([
    env.DB.prepare("DELETE FROM stores WHERE id = ?").bind(profile.store.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(profile.user.id)
  ]);
  for (const [prefix, ownerId, kind] of [["stores/", profile.store.id, "store"], ["users/", profile.user.id, "chair"]]) {
    for (const extension of ["jpg", "png", "webp"]) {
      try {
        await b2ObjectRequest(env, "DELETE", prefix + ownerId + "/" + kind + "." + extension);
      } catch (error) {
        if (!String(error?.message || "").includes("(404)") && !String(error?.message || "").includes("configuration is incomplete")) {
          console.error("MTMM photo cleanup failed:", error?.message || String(error));
        }
      }
    }
  }
  return json({ success: true, deleted: true });
}

async function logout() {
  // The client clears the Firebase session with firebaseAuth.signOut().
  return json({ success: true });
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
      else if (url.pathname === "/members/invite" && request.method === "POST") response = await memberInvite(request, env);
      else if (url.pathname === "/members/claim" && request.method === "POST") response = await memberClaim(request, env);
      else if (url.pathname === "/members/password-ready" && request.method === "POST") response = await memberPasswordReady(request, env);
      else if (url.pathname === "/members/password-status" && request.method === "GET") response = await memberPasswordStatus(url, env);
      else if (url.pathname === "/members" && request.method === "GET") response = await memberList(request, env);
      else if (url.pathname === "/presence" && request.method === "POST") response = await memberPresence(request, env);
      else if (url.pathname === "/media/upload" && request.method === "POST") response = await mediaUpload(request, env);
      else if (url.pathname === "/media/store" && request.method === "GET") response = await mediaGet(request, env, "store");
      else if (url.pathname === "/media/chair" && request.method === "GET") response = await mediaGet(request, env, "chair");
      else if (url.pathname === "/login" && request.method === "POST") response = await login(request, env);
      else if (url.pathname === "/account/delete" && request.method === "POST") response = await deleteChairpersonAccount(request, env);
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
