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
           s.status AS store_status, sm.role, sm.status AS membership_status
    FROM store_members sm JOIN stores s ON s.id = sm.store_id
    WHERE sm.user_id = ? AND sm.status IN ('active','pending') AND s.status = 'active'
    ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END
    LIMIT 1
  `).bind(user.id).first();
  if (!membership) return null;
  return {
    user: {
      id: user.id, fullName: user.full_name, phone: user.phone,
      email: user.email, gender: user.gender, role: membership.role
    },
    membershipStatus: membership.membership_status,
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

async function b2ObjectRequest(env, method, objectKey, bodyBytes, contentType, extraHeaders = {}) {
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
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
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
  if (!["store", "chair", "profile"].includes(kind)) return json({ error: "Unsupported photo type." }, 400);
  const { bytes, contentType, extension } = dataUrlBytes(body.dataUrl);
  if (kind === "store" && !profile.store?.id) return json({ error: "Your MTMM account is not linked to a store." }, 403);
  const ownerId = kind === "store" ? profile.store.id : profile.user.id;
  const objectKey = (kind === "store" ? "stores/" : "users/") + ownerId + "/" + kind + "." + extension;
  await b2ObjectRequest(env, "PUT", objectKey, bytes, contentType);
  return json({ success: true, kind }, 201);
}

async function mediaGet(request, env, kind) {
  const profile = await currentProfile(request, env);
  if (!profile) return json({ error: "Please sign in to view this photo." }, 401);
  if (!["store", "chair", "profile"].includes(kind)) return json({ error: "Photo not found." }, 404);
  if (kind === "store" && !profile.store?.id) return json({ error: "Your MTMM account is not linked to a store." }, 403);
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
  return {
    uid: user.localId,
    email: normalizeEmail(user.email),
    emailVerified: user.emailVerified === true,
    phoneNumber: normalizePhone(user.phoneNumber || ""),
    displayName: String(user.displayName || "")
  };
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
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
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


async function traderStoreLookup(url, env) {
  const email = normalizeEmail(url.searchParams.get("chairpersonEmail"));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
    return json({ error: "Enter the chairperson's registered account email." }, 400);
  }
  const store = await env.DB.prepare(`
    SELECT s.id, s.name, s.location
    FROM users u
    JOIN store_members sm ON sm.user_id = u.id AND sm.role = 'chairperson' AND sm.status = 'active'
    JOIN stores s ON s.id = sm.store_id AND s.status = 'active'
    WHERE u.email = ? COLLATE NOCASE AND u.status = 'active'
    LIMIT 1
  `).bind(email).first();
  if (!store) return json({ error: "No active MTMM store was found for that chairperson email." }, 404);
  return json({ store: { id: store.id, name: store.name, location: store.location } });
}

async function traderRequestCreate(request, env) {
  const identity = await firebaseIdentity(request, env);
  if (!identity || !identity.email) return json({ error: "Sign in with your email account before creating a trader account." }, 401);
  const body = await readJson(request);
  const fullName = String(body.fullName || "").trim();
  const phone = normalizePhone(body.phone);
  const chairpersonEmail = normalizeEmail(body.chairpersonEmail);
  const gender = String(body.gender || "").toLowerCase();
  if (fullName.length < 2 || fullName.length > 80) return json({ error: "Enter a valid full name." }, 400);
  if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) return json({ error: "Enter a valid phone number with country code." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email) || identity.email.length > 190) return json({ error: "A valid email address is required." }, 400);
  if (body.email && normalizeEmail(body.email) !== normalizeEmail(identity.email)) return json({ error: "The verified email address does not match the email entered on this form." }, 403);
  if (!["male", "female"].includes(gender)) return json({ error: "Select your gender." }, 400);
  const store = await env.DB.prepare(`
    SELECT s.id, s.name, s.location
    FROM users u
    JOIN store_members sm ON sm.user_id = u.id AND sm.role = 'chairperson' AND sm.status = 'active'
    JOIN stores s ON s.id = sm.store_id AND s.status = 'active'
    WHERE u.email = ? COLLATE NOCASE AND u.status = 'active'
    LIMIT 1
  `).bind(chairpersonEmail).first();
  if (!store) return json({ error: "No active MTMM store was found for that chairperson email." }, 404);

  // Idempotency: if the same verified Firebase identity already submitted this
  // exact request, return it rather than creating a second account or request.
  const pendingRequest = await env.DB.prepare(`
    SELECT id, store_id, chairperson_email, full_name, phone, email, gender, firebase_uid
    FROM trader_registration_requests
    WHERE status = 'pending' AND (firebase_uid = ? OR email = ? COLLATE NOCASE OR phone = ?)
    LIMIT 1
  `).bind(identity.uid, identity.email, phone).first();
  if (pendingRequest) {
    const sameRequest =
      normalizeEmail(pendingRequest.email) === normalizeEmail(identity.email) &&
      normalizePhone(pendingRequest.phone) === phone &&
      normalizeEmail(pendingRequest.chairperson_email) === chairpersonEmail &&
      pendingRequest.store_id === store.id;
    if (!sameRequest) return json({ error: "A trader request already exists for this email or phone number. Please contact the store chairperson." }, 409);
    const existingUser = await env.DB.prepare(`
      SELECT id, firebase_uid FROM users WHERE email = ? COLLATE NOCASE LIMIT 1
    `).bind(identity.email).first();
    if (!existingUser) return json({ error: "Your pending trader request exists, but its account record needs the chairperson's assistance." }, 409);
    if (existingUser.firebase_uid && existingUser.firebase_uid !== identity.uid && identity.emailVerified !== true) {
      return json({ error: "Verify this email address before reconnecting it to your existing MTMM account. Then sign in again." }, 403);
    }
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE users SET full_name = ?, phone = ?, gender = ?, firebase_uid = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
      `).bind(fullName, phone, gender, identity.uid, existingUser.id),
      env.DB.prepare(`
        UPDATE trader_registration_requests SET full_name = ?, phone = ?, gender = ?, firebase_uid = ?
        WHERE id = ? AND status = 'pending'
      `).bind(fullName, phone, gender, identity.uid, pendingRequest.id)
    ]);
    return json({
      request: { id: pendingRequest.id, status: "pending" },
      user: { id: existingUser.id, fullName, phone, email: identity.email, gender, role: "trader" },
      membershipStatus: "pending",
      store: { id: store.id, name: store.name, location: store.location }
    }, 200);
  }

  // Reuse an existing MTMM user row when it belongs to this same verified
  // Firebase identity. Firebase remains the credential store; passwords are
  // never copied into the MTMM database.
  const existingByEmail = await env.DB.prepare(`
    SELECT id, email, phone, firebase_uid
    FROM users WHERE email = ? COLLATE NOCASE LIMIT 1
  `).bind(identity.email).first();
  const existingByPhone = await env.DB.prepare(`
    SELECT id, email, phone, firebase_uid
    FROM users WHERE phone = ? LIMIT 1
  `).bind(phone).first();
  const existingByUid = await env.DB.prepare(`
    SELECT id, email, phone, firebase_uid
    FROM users WHERE firebase_uid = ? LIMIT 1
  `).bind(identity.uid).first();
  if (existingByUid && normalizeEmail(existingByUid.email) !== normalizeEmail(identity.email)) {
    return json({ error: "This sign-in is already linked to a different MTMM email address. Sign in with the account that owns that profile." }, 409);
  }
  if (existingByPhone && (!existingByEmail || existingByPhone.id !== existingByEmail.id)) {
    return json({ error: "That phone number is already linked to another MTMM account. Use the phone number on your existing account or contact the chairperson." }, 409);
  }
  const existing = existingByEmail || existingByUid;

  let userId;
  if (existing) {
    if (normalizeEmail(existing.email) !== normalizeEmail(identity.email)) {
      return json({ error: "That email belongs to a different MTMM account. Sign in with the account that owns those details." }, 409);
    }
    if (existing.firebase_uid && existing.firebase_uid !== identity.uid && identity.emailVerified !== true) {
      return json({ error: "Verify this email address before reconnecting it to your existing MTMM account. Then sign in again." }, 403);
    }
    const otherMembership = await env.DB.prepare(`
      SELECT store_id, role, status FROM store_members
      WHERE user_id = ? AND status IN ('active','pending')
      ORDER BY CASE role WHEN 'chairperson' THEN 0 ELSE 1 END
      LIMIT 1
    `).bind(existing.id).first();
    if (otherMembership) {
      if (otherMembership.store_id !== store.id || otherMembership.role !== "trader") {
        return json({ error: "This MTMM account is already linked to another store or role. Contact the chairperson if you need the account transferred." }, 409);
      }
      if (otherMembership.status === "active") {
        return json({
          request: { id: null, status: "approved" },
          user: { id: existing.id, fullName, phone, email: identity.email, gender, role: "trader" },
          membershipStatus: "active",
          store: { id: store.id, name: store.name, location: store.location }
        }, 200);
      }
    }
    userId = existing.id;
  } else {
    userId = crypto.randomUUID();
  }

  const requestId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  try {
    const statements = [];
    if (existing) {
      statements.push(env.DB.prepare(`
        UPDATE users
        SET full_name = ?, phone = ?, gender = ?, firebase_uid = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
      `).bind(fullName, phone, gender, identity.uid, userId));
    } else {
      statements.push(env.DB.prepare(`
        INSERT INTO users (id, full_name, phone, email, gender, firebase_uid)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(userId, fullName, phone, identity.email, gender, identity.uid));
    }
    statements.push(
      env.DB.prepare(`INSERT INTO store_members (id, store_id, user_id, role, status, last_seen_at)
        VALUES (?, ?, ?, 'trader', 'pending', strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        ON CONFLICT(store_id, user_id) DO UPDATE SET status = 'pending'`).bind(memberId, store.id, userId),
      env.DB.prepare(`INSERT INTO trader_registration_requests
        (id, store_id, chairperson_email, full_name, phone, email, gender, firebase_uid, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).bind(requestId, store.id, chairpersonEmail, fullName, phone, identity.email, gender, identity.uid)
    );
    await env.DB.batch(statements);
  } catch (error) {
    if (/unique|constraint/i.test(String(error?.message || ""))) return json({ error: "This email or phone number is already registered or has a pending request. Please contact the store chairperson." }, 409);
    throw error;
  }
  return json({
    request: { id: requestId, status: "pending" },
    user: { id: userId, fullName, phone, email: identity.email, gender, role: "trader" },
    membershipStatus: "pending",
    store: { id: store.id, name: store.name, location: store.location }
  }, existing ? 200 : 201);
}

async function traderRequestList(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only the chairperson can review trader membership requests." }, 403);
  const { results = [] } = await env.DB.prepare(`
    SELECT id, full_name AS fullName, phone, email, gender, created_at AS createdAt
    FROM trader_registration_requests
    WHERE store_id = ? AND status = 'pending'
    ORDER BY created_at DESC
  `).bind(profile.store.id).all();
  return json({ requests: results });
}

async function traderRequestDecision(request, env, requestId) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only the chairperson can confirm traders for this store." }, 403);
  const body = await readJson(request);
  const decision = String(body.decision || "");
  if (!["approve", "reject"].includes(decision)) return json({ error: "Choose approve or reject." }, 400);
  const application = await env.DB.prepare(`
    SELECT id, store_id, full_name, phone, email, gender, firebase_uid
    FROM trader_registration_requests
    WHERE id = ? AND store_id = ? AND status = 'pending'
    LIMIT 1
  `).bind(requestId, profile.store.id).first();
  if (!application) return json({ error: "This request is no longer pending or does not belong to your store." }, 404);
  const user = await env.DB.prepare("SELECT id FROM users WHERE firebase_uid = ? AND email = ? COLLATE NOCASE LIMIT 1")
    .bind(application.firebase_uid, application.email).first();
  const userId = user?.id || crypto.randomUUID();
  const membership = user ? await env.DB.prepare("SELECT id, status FROM store_members WHERE store_id = ? AND user_id = ? AND role = 'trader' LIMIT 1")
    .bind(profile.store.id, userId).first() : null;
  const statements = [];
  if (decision === "approve") {
    if (!user) {
      statements.push(env.DB.prepare("INSERT INTO users (id, full_name, phone, email, gender, firebase_uid) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(userId, application.full_name, application.phone, application.email, application.gender, application.firebase_uid));
      statements.push(env.DB.prepare("INSERT INTO store_members (id, store_id, user_id, role, status, last_seen_at) VALUES (?, ?, ?, 'trader', 'active', strftime('%Y-%m-%dT%H:%M:%fZ','now'))")
        .bind(crypto.randomUUID(), profile.store.id, userId));
    } else if (membership) {
      statements.push(env.DB.prepare("UPDATE store_members SET status = 'active' WHERE id = ? AND status IN ('pending','active')")
        .bind(membership.id));
    } else {
      statements.push(env.DB.prepare("INSERT INTO store_members (id, store_id, user_id, role, status, last_seen_at) VALUES (?, ?, ?, 'trader', 'active', strftime('%Y-%m-%dT%H:%M:%fZ','now'))")
        .bind(crypto.randomUUID(), profile.store.id, userId));
    }
  } else if (user && membership) {
    statements.push(env.DB.prepare("UPDATE store_members SET status = 'suspended' WHERE id = ? AND status = 'pending'")
      .bind(membership.id));
  }
  statements.push(env.DB.prepare(`
    UPDATE trader_registration_requests
    SET status = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), decided_by = ?
    WHERE id = ? AND store_id = ? AND status = 'pending'
  `).bind(decision === "approve" ? "approved" : "rejected", profile.user.id, requestId, profile.store.id));
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (/unique|constraint/i.test(String(error?.message || ""))) return json({ error: "The trader account could not be linked because its email or phone is already registered." }, 409);
    throw error;
  }
  return json({
    success: true,
    decision: decision === "approve" ? "approved" : "rejected",
    member: { id: userId, fullName: application.full_name, phone: application.phone, email: application.email, role: "trader" }
  }, 200);
}

async function memberList(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.user.role !== "chairperson") return json({ error: "Only the chairperson can view this store's member list." }, 403);
  const { results = [] } = await env.DB.prepare(`
    SELECT sm.id, u.full_name AS name, u.phone, u.email, u.gender,
      sm.role, NULL AS position, 'accepted' AS status, sm.last_seen_at, sm.created_at
    FROM store_members sm
    JOIN users u ON u.id = sm.user_id
    WHERE sm.store_id = ? AND sm.status = 'active' AND sm.role IN ('trader','committee_member')
    UNION ALL
    SELECT mi.id, mi.full_name AS name, mi.phone, mi.email, mi.gender,
      mi.role, mi.position, mi.status, NULL AS last_seen_at, mi.created_at
    FROM member_invitations mi
    WHERE mi.store_id = ? AND mi.status = 'invited'
    ORDER BY created_at DESC
  `).bind(profile.store.id, profile.store.id).all();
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


function marketOwner(profile) {
  return profile.user.role === "chairperson"
    ? { type: "store", id: profile.store.id }
    : { type: "user", id: profile.user.id };
}

const marketProductSelect = `
  SELECT p.id, p.store_id AS storeId, p.owner_type AS sellerType, p.owner_id AS sellerId,
         p.name, p.category, p.unit, p.price, p.stock, p.description,
         p.image_key AS imageKey, p.created_at AS createdAt,
         s.name AS storeName, s.location AS storeLocation,
         CASE WHEN p.owner_type = 'store' THEN s.name ELSE u.full_name END AS sellerName,
         CASE WHEN p.owner_type = 'store' THEN 'store' ELSE sm.role END AS sellerRole,
         s.location AS sellerLocation
  FROM market_products p
  JOIN stores s ON s.id = p.store_id
  JOIN users u ON u.id = p.created_by
  LEFT JOIN store_members sm ON sm.store_id = p.store_id AND sm.user_id = p.created_by AND sm.status = 'active'
`;

async function marketProductList(request, env) {
  const mine = new URL(request.url).searchParams.get("mine") === "1";
  let owner = null;
  if (mine) {
    const profile = await currentProfile(request, env);
    if (!profile || !["chairperson", "trader", "committee_member"].includes(profile.user.role)) {
      return json({ error: "Sign in with an active MTMM seller account to manage products." }, 401);
    }
    owner = marketOwner(profile);
  }
  const sql = marketProductSelect + " WHERE p.status = 'active' " +
    (mine ? "AND p.owner_type = ? AND p.owner_id = ? " : "") +
    "ORDER BY p.created_at DESC LIMIT 300";
  const query = env.DB.prepare(sql);
  const result = mine ? await query.bind(owner.type, owner.id).all() : await query.all();
  return json({ products: (result.results || []).map(p => ({
    ...p, imageUrl: p.imageKey ? "/api/products/" + encodeURIComponent(p.id) + "/image" : ""
  })) });
}

async function marketPublicProfile(url, env, type, id) {
  let seller;
  if (type === "store") {
    seller = await env.DB.prepare(
      "SELECT id, name, location FROM stores WHERE id = ? AND status = 'active'"
    ).bind(id).first();
    if (seller) seller = { id: seller.id, type: "store", name: seller.name, location: seller.location, role: "store" };
  } else {
    seller = await env.DB.prepare(`
      SELECT u.id, u.full_name AS name, s.location, s.name AS storeName, sm.role
      FROM users u
      JOIN store_members sm ON sm.user_id = u.id AND sm.status = 'active'
      JOIN stores s ON s.id = sm.store_id AND s.status = 'active'
      WHERE u.id = ? AND u.status = 'active'
      ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END LIMIT 1
    `).bind(id).first();
    if (seller) seller = { id: seller.id, type: "user", name: seller.name, location: seller.location, storeName: seller.storeName, role: seller.role };
  }
  if (!seller) return json({ error: "This seller profile is not available." }, 404);
  const products = await env.DB.prepare(
    marketProductSelect + " WHERE p.status = 'active' AND p.owner_type = ? AND p.owner_id = ? ORDER BY p.created_at DESC LIMIT 300"
  ).bind(type, id).all();
  return json({
    profile: seller,
    products: (products.results || []).map(p => ({
      ...p, imageUrl: p.imageKey ? "/api/products/" + encodeURIComponent(p.id) + "/image" : ""
    }))
  });
}
async function marketProductImage(url, env, productId) {
  const product = await env.DB.prepare("SELECT image_key FROM market_products WHERE id = ? AND status = 'active'").bind(productId).first();
  if (!product?.image_key) return json({ error: "Product photo not found." }, 404);
  try {
    const response = await b2ObjectRequest(env, "GET", product.image_key);
    return new Response(response.body, { status: 200, headers: { "Content-Type": response.headers.get("Content-Type") || "image/jpeg", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    if (String(error?.message || "").includes("(404)")) return json({ error: "Product photo not found." }, 404);
    throw error;
  }
}
async function marketProductSave(request, env, productId = null) {
  const profile = await currentProfile(request, env);
  if (!profile || !["chairperson", "trader", "committee_member"].includes(profile.user.role) || profile.membershipStatus !== "active") return json({ error: "Your store chairperson must approve your trader account before you can publish products." }, 403);
  const owner = marketOwner(profile);
  const body = await readJson(request);
  const name = String(body.name || "").trim(), category = String(body.category || "").trim(), unit = String(body.unit || "").trim(), description = String(body.description || "").trim();
  const price = Math.round(Number(body.price)), stock = Math.floor(Number(body.stock));
  if (name.length < 2 || name.length > 100) return json({ error: "Product name must be 2–100 characters." }, 400);
  if (category.length < 2 || category.length > 40) return json({ error: "Choose a product category." }, 400);
  if (!unit || unit.length > 50) return json({ error: "Enter the product size or selling unit." }, 400);
  if (!Number.isFinite(price) || price < 1 || price > 1000000000) return json({ error: "Enter a valid price in UGX." }, 400);
  if (!Number.isFinite(stock) || stock < 0 || stock > 1000000) return json({ error: "Enter a valid stock quantity." }, 400);
  if (description.length > 1000) return json({ error: "Product description must be 1,000 characters or fewer." }, 400);
  let existing = null;
  if (productId) {
    existing = await env.DB.prepare("SELECT id, image_key FROM market_products WHERE id = ? AND owner_type = ? AND owner_id = ? AND status = 'active'").bind(productId, owner.type, owner.id).first();
    if (!existing) return json({ error: "This product does not belong to your account." }, 404);
  }
  const id = productId || crypto.randomUUID();
  let imageKey = existing?.image_key || null;
  if (body.imageDataUrl) {
    const data = dataUrlBytes(body.imageDataUrl);
    // Use a fresh object key for every replacement so cached product images cannot go stale.
    imageKey = "products/" + id + "/" + crypto.randomUUID() + "." + data.extension;
    try {
      await b2ObjectRequest(env, "PUT", imageKey, data.bytes, data.contentType);
      // Verify through a one-byte ranged GET. Backblaze can reject HEAD even when
      // the same private object is readable; Range avoids downloading the full photo.
      const verification = await b2ObjectRequest(env, "GET", imageKey, undefined, undefined, { Range: "bytes=0-0" });
      if (verification.status !== 206 && verification.status !== 200) {
        throw new Error("Backblaze GET verification returned unexpected status " + verification.status + ".");
      }
      if (verification.body) await verification.body.cancel();
    } catch (error) {
      const diagnostic = String(error?.message || error || "Unknown Backblaze error").slice(0, 1200);
      console.error("MTMM product image upload failed:", diagnostic);
      return json({
        error: "Backblaze B2 could not save or verify this product photo.",
        code: "B2_OBJECT_REQUEST_FAILED",
        details: diagnostic
      }, 502);
    }
  }
  if (!productId) {
    await env.DB.prepare("INSERT INTO market_products (id, store_id, created_by, owner_type, owner_id, name, category, unit, price, stock, description, image_key, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')")
      .bind(id, profile.store.id, profile.user.id, owner.type, owner.id, name, category, unit, price, stock, description, imageKey).run();
  } else {
    await env.DB.prepare("UPDATE market_products SET name = ?, category = ?, unit = ?, price = ?, stock = ?, description = ?, image_key = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND owner_type = ? AND owner_id = ?")
      .bind(name, category, unit, price, stock, description, imageKey, id, owner.type, owner.id).run();
  }
  return json({ success: true, product: { id, storeId: profile.store.id, sellerType: owner.type, sellerId: owner.id, name, category, unit, price, stock, description, imageUrl: imageKey ? "/api/products/" + encodeURIComponent(id) + "/image" : "" } }, productId ? 200 : 201);
}
async function marketProductArchive(request, env, productId) {
  const profile = await currentProfile(request, env);
  if (!profile || !["chairperson", "trader", "committee_member"].includes(profile.user.role) || profile.membershipStatus !== "active") return json({ error: "Your store chairperson must approve your trader account before you can manage published products." }, 403);
  const owner = marketOwner(profile);
  const result = await env.DB.prepare("UPDATE market_products SET status = 'archived', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND owner_type = ? AND owner_id = ? AND status = 'active'").bind(productId, owner.type, owner.id).run();
  if (!Number(result.meta?.changes || 0)) return json({ error: "Product not found in your account." }, 404);
  return json({ success: true });
}
async function marketOrders(request, env) {
  if (request.method === "POST") {
    const body = await readJson(request), customerName = String(body.name || "").trim(), phone = String(body.phone || "").trim(), address = String(body.address || "").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    if (customerName.length < 2 || customerName.length > 100) return json({ error: "Enter your full name." }, 400);
    if (phone.replace(/\D/g, "").length < 7 || phone.length > 30) return json({ error: "Enter a valid phone number." }, 400);
    if (address.length < 3 || address.length > 300) return json({ error: "Enter a collection point or delivery address." }, 400);
    if (!items.length || items.length > 50) return json({ error: "Your basket is empty or contains too many items." }, 400);
    const lines = []; let total = 0;
    for (const item of items) {
      const id = String(item.id || ""), quantity = Math.floor(Number(item.qty));
      if (!id || !Number.isFinite(quantity) || quantity < 1 || quantity > 1000) return json({ error: "One of the basket quantities is invalid." }, 400);
      const p = await env.DB.prepare("SELECT id, store_id, owner_type, owner_id, name, price, stock FROM market_products WHERE id = ? AND status = 'active'").bind(id).first();
      if (!p) return json({ error: "A product in your basket is no longer available. Refresh the market and try again." }, 409);
      if (Number(p.stock) < quantity) return json({ error: p.name + " does not have enough stock for that quantity." }, 409);
      lines.push({ product:p, quantity }); total += Number(p.price) * quantity;
    }
    const orderId = "MTMM-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const statements = [env.DB.prepare("INSERT INTO market_orders (id, customer_name, customer_phone, delivery_address, total_amount, status) VALUES (?, ?, ?, ?, ?, 'received')").bind(orderId, customerName, phone, address, total)];
    for (const line of lines) {
      statements.push(env.DB.prepare("INSERT INTO market_order_items (id, order_id, product_id, store_id, owner_type, owner_id, product_name, unit_price, quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), orderId, line.product.id, line.product.store_id, line.product.owner_type, line.product.owner_id, line.product.name, line.product.price, line.quantity));
      statements.push(env.DB.prepare("UPDATE market_products SET stock = MAX(0, stock - ?), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND stock >= ?").bind(line.quantity, line.product.id, line.quantity));
    }
    await env.DB.batch(statements);
    return json({ success:true, order:{ id:orderId, name:customerName, phone, address, total, status:"received" } }, 201);
  }
  const profile = await currentProfile(request, env);
  if (!profile || !["chairperson", "trader", "committee_member"].includes(profile.user.role)) return json({ error: "Sign in with an active seller account to view its orders." }, 401);
  const owner = marketOwner(profile);
  const result = await env.DB.prepare("SELECT o.id, o.customer_name AS customerName, o.customer_phone AS customerPhone, o.delivery_address AS deliveryAddress, o.total_amount AS total, o.status, o.created_at AS createdAt, oi.product_name AS productName, oi.unit_price AS unitPrice, oi.quantity, oi.store_id AS storeId FROM market_order_items oi JOIN market_orders o ON o.id = oi.order_id WHERE oi.owner_type = ? AND oi.owner_id = ? ORDER BY o.created_at DESC LIMIT 200").bind(owner.type, owner.id).all();
  const grouped = new Map();
  for (const row of result.results || []) {
    if (!grouped.has(row.id)) grouped.set(row.id, { id:row.id, customerName:row.customerName, customerPhone:row.customerPhone, deliveryAddress:row.deliveryAddress, total:row.total, status:row.status, createdAt:row.createdAt, items:[] });
    grouped.get(row.id).items.push({ name:row.productName, price:row.unitPrice, qty:row.quantity });
  }
  return json({ orders:Array.from(grouped.values()) });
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
    SELECT s.id AS store_id, s.name AS store_name, s.location AS store_location,
           s.status AS store_status, sm.role, sm.status AS membership_status
    FROM store_members sm JOIN stores s ON s.id = sm.store_id
    WHERE sm.user_id = ? AND sm.status IN ('active','pending') AND s.status = 'active'
    ORDER BY CASE sm.role WHEN 'chairperson' THEN 0 ELSE 1 END
    LIMIT 1
  `).bind(user.id).first();
  if (!membership) return json({ error: "This account is not currently linked to an active store." }, 403);
  return json({
    user: { id: user.id, fullName: user.full_name, phone: user.phone, email: user.email, gender: user.gender, role: membership.role },
    membershipStatus: membership.membership_status,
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

async function messageStart(request, env) {
  const profile = await currentProfile(request, env);
  if (!profile || profile.membershipStatus !== "active") return json({ error: "Only active MTMM members can start conversations." }, 403);
  const body = await readJson(request), recipientId = String(body.recipientId || "").trim();
  if (!recipientId || recipientId === profile.user.id) return json({ error: "Choose another MTMM member." }, 400);
  const recipient = await env.DB.prepare("SELECT u.id FROM users u JOIN store_members sm ON sm.user_id = u.id AND sm.status = 'active' JOIN stores s ON s.id = sm.store_id AND s.status = 'active' WHERE u.id = ? AND u.status = 'active' LIMIT 1").bind(recipientId).first();
  if (!recipient) return json({ error: "That MTMM member is not available." }, 404);
  const low = profile.user.id < recipientId ? profile.user.id : recipientId, high = profile.user.id < recipientId ? recipientId : profile.user.id;
  let conversation = await env.DB.prepare("SELECT id FROM direct_conversations WHERE user_low = ? AND user_high = ?").bind(low, high).first();
  if (!conversation) {
    await env.DB.prepare("INSERT OR IGNORE INTO direct_conversations (id, user_low, user_high) VALUES (?, ?, ?)").bind(crypto.randomUUID(), low, high).run();
    conversation = await env.DB.prepare("SELECT id FROM direct_conversations WHERE user_low = ? AND user_high = ?").bind(low, high).first();
  }
  return json({ success: true, conversationId: conversation.id });
}

async function messageUserSearch(request, env) {
  const profile = await currentProfile(request, env); if (!profile) return json({ error: 'Sign in to find MTMM members.' }, 401);
  const q = String(new URL(request.url).searchParams.get('q') || '').trim().toLowerCase(); if (q.length < 2) return json({ users: [] });
  const result = await env.DB.prepare("SELECT DISTINCT u.id, u.full_name AS fullName, sm.role, s.name AS storeName FROM users u JOIN store_members sm ON sm.user_id=u.id AND sm.status='active' JOIN stores s ON s.id=sm.store_id AND s.status='active' WHERE u.status='active' AND u.id<>? AND (lower(u.full_name) LIKE ? OR lower(u.email) LIKE ?) ORDER BY u.full_name LIMIT 30").bind(profile.user.id, '%' + q + '%', '%' + q + '%').all();
  return json({ users: result.results || [] });
}
async function messageThreads(request, env) {
  const profile = await currentProfile(request, env); if (!profile) return json({ error: 'Sign in to view messages.' }, 401);
  const sql = "SELECT c.id, u.id AS otherUserId, u.full_name AS otherName, sm.role AS otherRole, (SELECT m.body FROM direct_messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS lastMessage, (SELECT COUNT(*) FROM direct_messages m WHERE m.conversation_id=c.id AND m.sender_id<>? AND m.read_at IS NULL) AS unread FROM direct_conversations c JOIN users u ON u.id=CASE WHEN c.user_low=? THEN c.user_high ELSE c.user_low END LEFT JOIN store_members sm ON sm.user_id=u.id AND sm.status='active' WHERE c.user_low=? OR c.user_high=? GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 100";
  const result = await env.DB.prepare(sql).bind(profile.user.id, profile.user.id, profile.user.id, profile.user.id).all(); return json({ threads: result.results || [] });
}
async function messageHistory(request, env, id) {
  const profile = await currentProfile(request, env); if (!profile) return json({ error: 'Sign in to open messages.' }, 401);
  const conversation = await env.DB.prepare('SELECT id FROM direct_conversations WHERE id=? AND (user_low=? OR user_high=?)').bind(id, profile.user.id, profile.user.id).first(); if (!conversation) return json({ error: 'Conversation not found.' }, 404);
  const result = await env.DB.prepare('SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM direct_messages WHERE conversation_id=? ORDER BY created_at ASC LIMIT 500').bind(id).all();
  await env.DB.prepare("UPDATE direct_messages SET read_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE conversation_id=? AND sender_id<>? AND read_at IS NULL").bind(id, profile.user.id).run(); return json({ messages: result.results || [] });
}
async function messageStart(request, env) {
  const profile = await currentProfile(request, env); if (!profile || profile.membershipStatus !== 'active') return json({ error: 'Only active MTMM members can start conversations.' }, 403);
  const body = await readJson(request), recipientId = String(body.recipientId || '').trim(); if (!recipientId || recipientId === profile.user.id) return json({ error: 'Choose another MTMM member.' }, 400);
  const recipient = await env.DB.prepare("SELECT u.id FROM users u JOIN store_members sm ON sm.user_id=u.id AND sm.status='active' JOIN stores s ON s.id=sm.store_id AND s.status='active' WHERE u.id=? AND u.status='active' LIMIT 1").bind(recipientId).first(); if (!recipient) return json({ error: 'That MTMM member is not available.' }, 404);
  const low = profile.user.id < recipientId ? profile.user.id : recipientId, high = profile.user.id < recipientId ? recipientId : profile.user.id;
  let conversation = await env.DB.prepare('SELECT id FROM direct_conversations WHERE user_low=? AND user_high=?').bind(low, high).first();
  if (!conversation) { await env.DB.prepare('INSERT OR IGNORE INTO direct_conversations (id,user_low,user_high) VALUES (?,?,?)').bind(crypto.randomUUID(), low, high).run(); conversation = await env.DB.prepare('SELECT id FROM direct_conversations WHERE user_low=? AND user_high=?').bind(low, high).first(); }
  return json({ success: true, conversationId: conversation.id });
}
async function messageSend(request, env) {
  const profile = await currentProfile(request, env); if (!profile || profile.membershipStatus !== 'active') return json({ error: 'Only active MTMM members can send messages.' }, 403);
  const body = await readJson(request), conversationId = String(body.conversationId || ''), message = String(body.message || '').trim(); if (!conversationId || !message || message.length > 4000) return json({ error: 'Enter a message of 1–4,000 characters.' }, 400);
  const conversation = await env.DB.prepare('SELECT id FROM direct_conversations WHERE id=? AND (user_low=? OR user_high=?)').bind(conversationId, profile.user.id, profile.user.id).first(); if (!conversation) return json({ error: 'Conversation not found.' }, 404);
  const id = crypto.randomUUID(); await env.DB.batch([env.DB.prepare('INSERT INTO direct_messages (id,conversation_id,sender_id,body) VALUES (?,?,?,?)').bind(id, conversationId, profile.user.id, message), env.DB.prepare("UPDATE direct_conversations SET updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(conversationId)]);
  return json({ success: true, message: { id, senderId: profile.user.id, body: message } }, 201);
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
      if (url.pathname === "/messages/users" && request.method === "GET") response = await messageUserSearch(request, env);
      else if (url.pathname === "/messages/threads" && request.method === "GET") response = await messageThreads(request, env);
      else if (url.pathname.startsWith("/messages/threads/") && request.method === "GET") response = await messageHistory(request, env, decodeURIComponent(url.pathname.split("/")[3]));
      else if (url.pathname === "/messages/start" && request.method === "POST") response = await messageStart(request, env);
      else if (url.pathname === "/messages/send" && request.method === "POST") response = await messageSend(request, env);
      if (url.pathname === "/products" && request.method === "GET") response = await marketProductList(request, env);
      else if (/^\/profiles\/(store|user)\/[^/]+$/.test(url.pathname) && request.method === "GET") {
        const parts = url.pathname.split("/");
        response = await marketPublicProfile(url, env, parts[2], decodeURIComponent(parts[3]));
      }
      else if (url.pathname === "/products" && request.method === "POST") response = await marketProductSave(request, env);
      else if (url.pathname === "/orders" && (request.method === "GET" || request.method === "POST")) response = await marketOrders(request, env);
      else if (/^\/products\/[^/]+\/image$/.test(url.pathname) && request.method === "GET") response = await marketProductImage(url, env, decodeURIComponent(url.pathname.split("/")[2]));
      else if (/^\/products\/[^/]+\/archive$/.test(url.pathname) && request.method === "POST") response = await marketProductArchive(request, env, decodeURIComponent(url.pathname.split("/")[2]));
      else if (/^\/products\/[^/]+$/.test(url.pathname) && request.method === "POST") response = await marketProductSave(request, env, decodeURIComponent(url.pathname.split("/")[2]));
      else if (url.pathname === "/register" && request.method === "POST") response = await register(request, env);
      else if (url.pathname === "/trader-requests/store" && request.method === "GET") response = await traderStoreLookup(url, env);
      else if (url.pathname === "/trader-requests" && request.method === "POST") response = await traderRequestCreate(request, env);
      else if (url.pathname === "/trader-requests" && request.method === "GET") response = await traderRequestList(request, env);
      else if (url.pathname.startsWith("/trader-requests/") && url.pathname.endsWith("/decision") && request.method === "POST") response = await traderRequestDecision(request, env, decodeURIComponent(url.pathname.split("/")[2]));
      else if (url.pathname === "/members/invite" && request.method === "POST") response = await memberInvite(request, env);
      else if (url.pathname === "/members/claim" && request.method === "POST") response = await memberClaim(request, env);
      else if (url.pathname === "/members/password-ready" && request.method === "POST") response = await memberPasswordReady(request, env);
      else if (url.pathname === "/members/password-status" && request.method === "GET") response = await memberPasswordStatus(url, env);
      else if (url.pathname === "/members" && request.method === "GET") response = await memberList(request, env);
      else if (url.pathname === "/presence" && request.method === "POST") response = await memberPresence(request, env);
      else if (url.pathname === "/media/upload" && request.method === "POST") response = await mediaUpload(request, env);
      else if (url.pathname === "/media/store" && request.method === "GET") response = await mediaGet(request, env, "store");
      else if (url.pathname === "/media/chair" && request.method === "GET") response = await mediaGet(request, env, "chair");
      else if (url.pathname === "/media/profile" && request.method === "GET") response = await mediaGet(request, env, "profile");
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
