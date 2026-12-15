/**
 * Our Secret Space - Cloudflare Workers Backend API (v4.0: Cron Anniversary Push, Time Capsules, Mood Sync, Typing Indicator, D1 Indexes)
 * Domain: https://uncommonweneed.shop
 *
 * 필수 Secret:
 *   npx wrangler secret put admin_key
 * 선택 Secret:
 *   npx wrangler secret put SESSION_SECRET
 */

const SESSION_COOKIE_NAME = "our_space_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30일
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

const ALLOWED_IMAGE_MIMES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const ALLOWED_ORIGINS = new Set([
  "https://uncommonweneed.shop",
  "https://www.uncommonweneed.shop",
]);

// Worker 인스턴스당 1회만 테이블 초기화 (매 GET마다 CREATE TABLE 반복 실행 제거)
let tablesInitialized = false;

async function ensureTablesOnce(env) {
  if (tablesInitialized) return;
  try {
    await env.DB.batch([
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL,
          author TEXT NOT NULL,
          username TEXT NOT NULL DEFAULT 'ourlove',
          content TEXT NOT NULL,
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_questions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          question TEXT NOT NULL,
          category TEXT DEFAULT '일상',
          created_by TEXT DEFAULT '우리',
          answer_hyoni TEXT DEFAULT '',
          answer_hini TEXT DEFAULT '',
          answered_at_hyoni TEXT DEFAULT '',
          answered_at_hini TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_places (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          category TEXT DEFAULT '맛집',
          address TEXT DEFAULT '',
          naver_map_url TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          author TEXT DEFAULT '우리',
          visited INTEGER DEFAULT 0,
          rating INTEGER DEFAULT 5,
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS daily_planner (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_date TEXT NOT NULL UNIQUE,
          title TEXT DEFAULT '',
          timetable_json TEXT DEFAULT '[]',
          packing_items_json TEXT DEFAULT '[]',
          notes TEXT DEFAULT '',
          created_at TEXT,
          updated_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_coupons (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          issuer TEXT NOT NULL,
          receiver TEXT NOT NULL,
          status TEXT DEFAULT 'available',
          used_at TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_role TEXT NOT NULL DEFAULT 'couple',
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          user_agent TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_chat (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender TEXT NOT NULL,
          message TEXT DEFAULT '',
          image_url TEXT DEFAULT '',
          reply_to_id INTEGER DEFAULT 0,
          reply_preview TEXT DEFAULT '',
          reactions_json TEXT DEFAULT '{}',
          is_edited INTEGER DEFAULT 0,
          is_deleted INTEGER DEFAULT 0,
          updated_at TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS time_capsules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          sender TEXT NOT NULL,
          receiver TEXT NOT NULL,
          unlock_date TEXT NOT NULL,
          is_opened INTEGER DEFAULT 0,
          created_at TEXT
        )
      `),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_couple_chat_created ON couple_chat(created_at)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_daily_planner_date ON daily_planner(plan_date)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_time_capsules_unlock ON time_capsules(unlock_date)"),
    ]);
    // 기존 couple_chat 테이블이 있을 경우 신규 컬럼만 안전하게 점진 마이그레이션
    const chatMigrations = [
      "ALTER TABLE couple_chat ADD COLUMN reply_to_id INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN reply_preview TEXT DEFAULT ''",
      "ALTER TABLE couple_chat ADD COLUMN reactions_json TEXT DEFAULT '{}'",
      "ALTER TABLE couple_chat ADD COLUMN is_edited INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN is_deleted INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN updated_at TEXT DEFAULT ''",
    ];
    for (const sql of chatMigrations) {
      try { await env.DB.prepare(sql).run(); } catch (_) {}
    }
    tablesInitialized = true;
  } catch (e) {
    // 일부 테이블이 이미 다르거나 제약이 있어도 개별 API에서 fallback 처리
    tablesInitialized = true;
  }
}

function getAllowedOrigin(request, env, url) {
  const origin = request.headers.get("Origin");
  if (!origin) return url.origin;
  if (origin === url.origin) return origin;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN) return origin;
  if (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")) {
    return origin;
  }
  return null;
}

function getSecurityHeaders(allowedOrigin) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  if (allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function base64UrlEncode(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecodeToString(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

async function timingSafeStringEqual(a, b) {
  const [hashA, hashB] = await Promise.all([sha256Bytes(String(a)), sha256Bytes(String(b))]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i++) diff |= hashA[i] ^ hashB[i];
  return diff === 0;
}

async function hmacSign(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64UrlEncode(sig);
}

async function createSessionToken(secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({ iat: now, exp: now + SESSION_MAX_AGE, v: 1 });
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(payload));
  const sig = await hmacSign(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== "string" || !token.includes(".")) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  const expectedSig = await hmacSign(payloadB64, secret);
  if (!(await timingSafeStringEqual(sig, expectedSig))) return false;
  try {
    const payload = JSON.parse(base64UrlDecodeToString(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    return typeof payload.exp === "number" && payload.exp > now;
  } catch (e) {
    return false;
  }
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const c of cookieHeader.split(";")) {
    const idx = c.indexOf("=");
    if (idx === -1) continue;
    if (c.slice(0, idx).trim() === name) return c.slice(idx + 1).trim();
  }
  return "";
}

function buildSessionCookie(token, isHttps, maxAge = SESSION_MAX_AGE) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function getAdminKey(env) {
  return String(env.admin_key || env.ADMIN_KEY || "").trim();
}

function getSessionSecret(env, adminKey) {
  return String(env.SESSION_SECRET || env.session_secret || `our-secret-space:${adminKey}`);
}

function validateImageFile(file) {
  if (!file || typeof file !== "object" || !file.size) {
    return { ok: false, error: "유효한 이미지 파일이 아닙니다." };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "이미지 크기는 10MB 이하만 업로드할 수 있습니다." };
  }
  const mime = String(file.type || "").toLowerCase();
  const ext = ALLOWED_IMAGE_MIMES[mime];
  if (!ext) {
    return { ok: false, error: "JPG, PNG, WEBP, GIF, AVIF 이미지만 업로드할 수 있습니다." };
  }
  return { ok: true, mime, ext };
}

// ============================================================================
// [Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) 자체 엔진 + ntfy 백업]
// ============================================================================
function base64UrlToBytes(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(str || "").length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatUint8(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function hmacSha256Bytes(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

async function hkdfExpandBytes(prk, info, length) {
  const t1 = await hmacSha256Bytes(prk, concatUint8(info, new Uint8Array([1])));
  return t1.slice(0, length);
}

function normalizePushRole(name) {
  const s = String(name || "").trim();
  if (!s) return "couple";
  if (s === "효니" || s === "남자친구" || s.includes("효") || s.toLowerCase() === "hyoni") return "hyoni";
  if (s === "히니" || s === "여자친구" || s.includes("히") || s.includes("희") || s.toLowerCase() === "hini") return "hini";
  return "couple";
}

async function getOrCreateVapidKeys(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'webpush_vapid_keys'").first();
    if (row && row.value) {
      const parsed = JSON.parse(row.value);
      if (parsed && parsed.publicKey && parsed.privateJwk) return parsed;
    }
  } catch (_) {}

  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const publicKey = base64UrlEncode(rawPub);
  const record = { publicKey, privateJwk };
  const jsonStr = JSON.stringify(record);
  await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES ('webpush_vapid_keys', ?) ON CONFLICT(key) DO UPDATE SET value = ?")
    .bind(jsonStr, jsonStr)
    .run();
  return record;
}

async function buildVapidAuthHeader(endpointUrl, vapid) {
  const origin = new URL(endpointUrl).origin;
  const headerB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    aud: origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: "mailto:admin@uncommonweneed.shop",
  })));
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const privKey = await crypto.subtle.importKey("jwk", vapid.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sigBytes = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privKey, signingInput));
  const jwt = `${headerB64}.${payloadB64}.${base64UrlEncode(sigBytes)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

async function encryptWebPushPayload(p256dhB64, authB64, payloadStr) {
  const uaPubBytes = base64UrlToBytes(p256dhB64);
  const authSecret = base64UrlToBytes(authB64);
  const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const asKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKp.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, asKp.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const te = new TextEncoder();
  const prkKey = await hmacSha256Bytes(authSecret, sharedSecret);
  const keyInfo = concatUint8(te.encode("WebPush: info\0"), uaPubBytes, asPubBytes);
  const ikm = await hkdfExpandBytes(prkKey, keyInfo, 32);

  const prk = await hmacSha256Bytes(salt, ikm);
  const cek = await hkdfExpandBytes(prk, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpandBytes(prk, te.encode("Content-Encoding: nonce\0"), 12);

  const padded = concatUint8(te.encode(payloadStr), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

  const rsBytes = new Uint8Array([0, 0, 16, 0]); // 4096
  const idlen = new Uint8Array([asPubBytes.length]); // 65
  return concatUint8(salt, rsBytes, idlen, asPubBytes, ciphertext);
}

async function sendSingleWebPush(env, sub, vapid, payloadObj) {
  try {
    const authHeader = await buildVapidAuthHeader(sub.endpoint, vapid);
    const bodyBytes = await encryptWebPushPayload(sub.p256dh, sub.auth, JSON.stringify(payloadObj));
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Authorization": authHeader,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": "86400",
        "Urgency": "high",
      },
      body: bodyBytes,
    });
    if (res.status === 404 || res.status === 410) {
      // 만료된 브라우저 구독은 자동 정리
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run().catch(() => {});
      return { ok: false, status: res.status, role: sub.user_role, error: "만료된 기기 구독 자동 삭제" };
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, status: res.status, role: sub.user_role, error: errTxt.slice(0, 120) || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, role: sub.user_role };
  } catch (e) {
    return { ok: false, role: sub.user_role, error: e?.message || "전송 오류" };
  }
}

async function sendNtfyBackup(env, { title, body, clickUrl, sender = "", testAll = false }) {
  try {
    const rowsRes = await env.DB.prepare(
      "SELECT key, value FROM site_settings WHERE key IN ('push_ntfy_topic', 'push_ntfy_topic_hyoni', 'push_ntfy_topic_hini')"
    ).all().catch(() => ({ results: [] }));
    const cfg = {};
    for (const r of (rowsRes.results || [])) cfg[r.key] = String(r.value || "").trim();

    const sharedTopic = cfg.push_ntfy_topic || String(env.NTFY_TOPIC || "").trim();
    const hyoniTopic = cfg.push_ntfy_topic_hyoni || "";
    const hiniTopic = cfg.push_ntfy_topic_hini || "";

    const role = normalizePushRole(sender);
    const targetTopics = new Set();
    if (testAll) {
      if (sharedTopic) targetTopics.add(sharedTopic);
      if (hyoniTopic) targetTopics.add(hyoniTopic);
      if (hiniTopic) targetTopics.add(hiniTopic);
    } else if (role === "hyoni") {
      if (hiniTopic) targetTopics.add(hiniTopic);
      else if (sharedTopic) targetTopics.add(sharedTopic);
    } else if (role === "hini") {
      if (hyoniTopic) targetTopics.add(hyoniTopic);
      else if (sharedTopic) targetTopics.add(sharedTopic);
    } else {
      if (sharedTopic) targetTopics.add(sharedTopic);
    }
    if (targetTopics.size === 0) return [];

    return await Promise.all(Array.from(targetTopics).map(async (rawTopic) => {
      let serverUrl = "https://ntfy.sh";
      let topicName = String(rawTopic || "").trim();
      if (topicName.startsWith("http://") || topicName.startsWith("https://")) {
        try {
          const u = new URL(topicName);
          serverUrl = u.origin;
          topicName = u.pathname.replace(/^\/+/, "");
        } catch (_) {}
      }
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(topicName)) {
        return { topic: topicName, ok: false, error: "토픽 이름은 영문·숫자·-·_만 가능합니다." };
      }
      try {
        const res = await fetch(serverUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            topic: topicName,
            title: String(title || "Our Secret Space 💖"),
            message: String(body || "새로운 소식이 도착했어요!"),
            priority: 4,
            tags: ["sparkling_heart"],
            ...(clickUrl ? { click: clickUrl } : {}),
          }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          return { topic: topicName, ok: false, status: res.status, error: t.slice(0, 120) || `HTTP ${res.status}` };
        }
        return { topic: topicName, ok: true, status: res.status };
      } catch (e) {
        return { topic: topicName, ok: false, error: e?.message || "네트워크 오류" };
      }
    }));
  } catch (e) {
    return [{ ok: false, error: e?.message || "ntfy 오류" }];
  }
}

// 통합 푸시 발송: 브라우저 Web Push(기본·무료·무제한) 우선, 구독 기기 없을 때만 ntfy 백업 사용
async function sendMobilePush(env, ctx, { title, body, clickUrl, sender = "", testAll = false, mode = "webpush" }) {
  const run = async () => {
    if (mode === "ntfy") {
      return await sendNtfyBackup(env, { title, body, clickUrl, sender, testAll: true });
    }

    const senderRole = normalizePushRole(sender);
    let subs = [];
    try {
      if (testAll || senderRole === "couple") {
        const r = await env.DB.prepare("SELECT * FROM push_subscriptions").all();
        subs = r.results || [];
      } else {
        const targetRole = senderRole === "hyoni" ? "hini" : "hyoni";
        const r = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_role = ? OR user_role = 'couple'")
          .bind(targetRole)
          .all();
        subs = r.results || [];
      }
    } catch (_) {
      subs = [];
    }

    if (subs.length > 0) {
      const vapid = await getOrCreateVapidKeys(env);
      const payload = {
        title: String(title || "Our Secret Space 💖"),
        body: String(body || "새로운 소식이 도착했어요!"),
        url: clickUrl || "/",
      };
      return await Promise.all(subs.map((sub) => sendSingleWebPush(env, sub, vapid, payload)));
    }

    // 브라우저 푸시 구독 기기가 아직 없는 경우에만 백업 ntfy 시도 (단, webpush 전용 테스트에서는 제외)
    if (!testAll) {
      return await sendNtfyBackup(env, { title, body, clickUrl, sender, testAll: false });
    }
    return [];
  };

  if (ctx && typeof ctx.waitUntil === "function" && !testAll) {
    ctx.waitUntil(run());
    return true;
  }
  return await run();
}

function getKstDateString(offsetDays = 0) {
  const now = new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function sanitizeCapsuleForClient(c, todayKst) {
  const unlock = String(c.unlock_date || "");
  const locked = unlock > todayKst;
  return {
    id: c.id,
    title: c.title || "",
    content: locked ? "" : (c.content || ""),
    sender: c.sender || "우리",
    receiver: c.receiver || "우리",
    unlock_date: unlock,
    is_opened: Number(c.is_opened || 0),
    created_at: c.created_at || "",
    locked,
  };
}

async function runDailyAnniversaryCheck(env, ctx, baseOrigin, isManualTest = false) {
  await ensureTablesOnce(env);
  const todayKst = getKstDateString(0);
  const tomorrowKst = getKstDateString(1);
  const alerts = [];

  // 1) D-Day 기념일 (100일 단위, 1~10주년) 체크
  try {
    const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'dday_date'").first();
    if (row && row.value) {
      const startMs = Date.parse(`${row.value}T00:00:00Z`);
      const todayMs = Date.parse(`${todayKst}T00:00:00Z`);
      if (!Number.isNaN(startMs) && !Number.isNaN(todayMs)) {
        const days = Math.round((todayMs - startMs) / 86400000) + 1;
        const milestones = [100, 200, 300, 365, 500, 730, 1000, 1095, 1460, 1825];
        if (milestones.includes(days)) {
          alerts.push({ title: `🎉 오늘은 우리 만난 지 ${days}일!`, body: "소중한 기념일을 축하해요 💖", url: baseOrigin });
        } else if (milestones.includes(days + 1)) {
          alerts.push({ title: `✨ 내일은 우리 만난 지 ${days + 1}일!`, body: "다가오는 기념일을 준비해보세요 💕", url: baseOrigin });
        }
      }
    }
  } catch (_) {}

  // 2) 오늘/내일 캘린더 일정 체크
  try {
    const { results } = await env.DB.prepare("SELECT id, author FROM posts ORDER BY id DESC LIMIT 200").all();
    for (const p of (results || [])) {
      const prts = String(p.author || "").split("|");
      const title = prts[2] || "일정";
      const cat = prts[3] || "";
      const dateStr = prts[4] || "";
      if (cat !== "일정") continue;
      if (dateStr === todayKst) {
        alerts.push({ title: `📅 오늘 일정: ${title}`, body: "오늘 예정된 우리들의 약속이에요!", url: `${baseOrigin}/?open=post&id=${p.id}` });
      } else if (dateStr === tomorrowKst) {
        alerts.push({ title: `⏰ 내일 일정: ${title}`, body: "내일 데이트 준비물을 플래너에서 확인해보세요!", url: `${baseOrigin}/?open=post&id=${p.id}` });
      }
    }
  } catch (_) {}

  // 3) 오늘 개봉되는 타임캡슐 편지 체크
  try {
    const { results } = await env.DB.prepare("SELECT id, title, sender FROM time_capsules WHERE unlock_date = ? AND COALESCE(is_opened, 0) = 0")
      .bind(todayKst)
      .all();
    for (const c of (results || [])) {
      alerts.push({
        title: `⏳ 타임캡슐이 열렸어요!`,
        body: `${c.sender}님이 남긴 "${c.title}" 편지를 지금 확인해보세요 💌`,
        url: `${baseOrigin}/?open=capsules`,
      });
    }
  } catch (_) {}

  for (const a of alerts.slice(0, 5)) {
    await sendMobilePush(env, ctx, {
      title: a.title,
      body: a.body,
      clickUrl: a.url,
      testAll: true,
      mode: "webpush",
    });
  }
  return { todayKst, alertCount: alerts.length, alerts, isManualTest };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isHttps = url.protocol === "https:";
    const allowedOrigin = getAllowedOrigin(request, env, url);
    const secHeaders = getSecurityHeaders(allowedOrigin);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...secHeaders,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key, X-Requested-With",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const jsonResponse = (data, status = 200, extraHeaders = {}) => {
      return new Response(JSON.stringify(data), {
        status,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          ...secHeaders,
          ...extraHeaders,
        },
      });
    };

    // 정적 파일 서빙 (API 경로 외: index.html, manifest.json, sw.js 등)
    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) {
        const assetRes = await env.ASSETS.fetch(request);
        const newHeaders = new Headers(assetRes.headers);
        newHeaders.set("X-Content-Type-Options", "nosniff");
        newHeaders.set("X-Frame-Options", "DENY");
        newHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
        const ct = (assetRes.headers.get("Content-Type") || "").toLowerCase();
        if (url.pathname === "/sw.js") {
          newHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
          newHeaders.set("Service-Worker-Allowed", "/");
        } else if (url.pathname === "/" || url.pathname.endsWith(".html") || url.pathname === "/manifest.json" || ct.includes("text/html")) {
          // 배포 즉시 모바일/PC 브라우저에 새 버전이 바로 반영되도록 HTML 캐시 차단
          newHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
          newHeaders.set("Pragma", "no-cache");
        } else if (url.pathname === "/icon-192.png" || url.pathname === "/icon-512.png" || url.pathname === "/apple-touch-icon.png") {
          newHeaders.set("Cache-Control", url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
        } else if ((url.pathname === "/app.css" || url.pathname === "/app.js") && url.searchParams.has("v")) {
          newHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
        }
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers: newHeaders,
        });
      }
      return new Response("Not found", { status: 404 });
    }

    // Cloudflare Secret `admin_key` 확인
    const adminKey = getAdminKey(env);
    if (!adminKey) {
      return jsonResponse(
        { error: "서버에 admin_key Secret이 설정되지 않았습니다. Cloudflare 대시보드에서 admin_key를 등록해주세요." },
        500
      );
    }
    const sessionSecret = getSessionSecret(env, adminKey);

    // 1-A. [인증 API] 로그인
    if (url.pathname === "/api/login" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const inputPw = String(reqData.password || reqData.pw || reqData.admin_key || "").trim();
        if (!inputPw) return jsonResponse({ error: "비밀번호(admin_key)를 입력해주세요." }, 400);

        const isValid = await timingSafeStringEqual(inputPw, adminKey);
        if (!isValid) return jsonResponse({ error: "비밀번호가 올바르지 않습니다. 다시 입력해 주세요." }, 401);

        const token = await createSessionToken(sessionSecret);
        return jsonResponse(
          { success: true, username: "ourlove", fullName: "우리", isAdmin: true, status: "approved" },
          200,
          { "Set-Cookie": buildSessionCookie(token, isHttps) }
        );
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 1-B. [인증 API] 로그아웃
    if (url.pathname === "/api/logout" && request.method === "POST") {
      return jsonResponse({ success: true }, 200, { "Set-Cookie": buildSessionCookie("", isHttps, 0) });
    }

    // [전역 API 인증 미들웨어]
    const headerAdminKey = (request.headers.get("X-Admin-Key") || "").trim();
    const sessionCookie = getCookie(request, SESSION_COOKIE_NAME);

    let isAuthorized = false;
    if (headerAdminKey && (await timingSafeStringEqual(headerAdminKey, adminKey))) {
      isAuthorized = true;
    } else if (sessionCookie && (await verifySessionToken(sessionCookie, sessionSecret))) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      return jsonResponse({ error: "인증이 필요합니다. 다시 로그인해 주세요." }, 401);
    }

    // 1-C. [세션 확인]
    if (url.pathname === "/api/me" && request.method === "GET") {
      return jsonResponse({ authenticated: true });
    }

    await ensureTablesOnce(env);

    // 내부 백업 키(site_settings 응답 비대화 방지)
    const INTERNAL_SETTING_KEYS = new Set([
      "couple_questions_json",
      "couple_places_json",
      "daily_planner_json",
      "couple_coupons_json",
      "chat_read_state",
      "chat_typing_state",
      "time_capsules_json",
      "webpush_vapid_keys",
    ]);

    const getSettingJson = async (key, defaultVal = []) => {
      try {
        const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first();
        if (row && row.value) return JSON.parse(row.value);
      } catch (e) {}
      return defaultVal;
    };

    const saveSettingJson = async (key, data) => {
      try {
        const jsonStr = JSON.stringify(data);
        await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
          .bind(key, jsonStr, jsonStr)
          .run();
        return true;
      } catch (e) {
        return false;
      }
    };

    const deleteR2ByUrl = async (imageUrl) => {
      if (!imageUrl || typeof imageUrl !== "string" || !imageUrl.startsWith("/api/images/")) return;
      const key = imageUrl.replace("/api/images/", "").split("?")[0];
      if (!key) return;
      try {
        await env.BUCKET.delete(key);
        const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(key)}`, { method: "GET" });
        await caches.default.delete(cacheKey);
      } catch (e) {}
    };

    // 2. [초고속 통합 부트스트랩 API] 첫 화면 진입 시 7개 API 호출을 1회 D1 배치로 단축
    if (url.pathname === "/api/bootstrap" && request.method === "GET") {
      try {
        const today = url.searchParams.get("date") || new Date().toISOString().split("T")[0];
        const batchResults = await env.DB.batch([
          env.DB.prepare("SELECT key, value FROM site_settings"),
          env.DB.prepare("SELECT * FROM posts ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM comments ORDER BY id ASC"),
          env.DB.prepare("SELECT * FROM daily_planner WHERE plan_date = ?").bind(today),
          env.DB.prepare("SELECT * FROM couple_places ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_questions ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_coupons ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_chat ORDER BY id DESC LIMIT 60"),
          env.DB.prepare("SELECT * FROM time_capsules ORDER BY unlock_date ASC, id DESC"),
        ]);

        const rawSettings = batchResults[0]?.results || [];
        const settings = {};
        const fallbackMap = {};
        for (const r of rawSettings) {
          if (INTERNAL_SETTING_KEYS.has(r.key)) {
            try { fallbackMap[r.key] = JSON.parse(r.value); } catch (e) {}
          } else {
            settings[r.key] = r.value;
          }
        }

        const posts = batchResults[1]?.results || [];
        const comments = batchResults[2]?.results || [];
        const todayPlanRow = (batchResults[3]?.results || [])[0] ||
          (fallbackMap.daily_planner_json && fallbackMap.daily_planner_json[today]) ||
          { plan_date: today, timetable_json: "[]", packing_items_json: "[]", notes: "" };
        const places = (batchResults[4]?.results?.length ? batchResults[4].results : fallbackMap.couple_places_json) || [];
        const questions = (batchResults[5]?.results?.length ? batchResults[5].results : fallbackMap.couple_questions_json) || [];
        const coupons = (batchResults[6]?.results?.length ? batchResults[6].results : fallbackMap.couple_coupons_json) || [];
        const chats = (batchResults[7]?.results || []).reverse();

        const chatReadState = (fallbackMap.chat_read_state && typeof fallbackMap.chat_read_state === "object")
          ? fallbackMap.chat_read_state
          : {};
        const todayKst = getKstDateString();
        const rawCapsules = (batchResults[8]?.results?.length ? batchResults[8].results : fallbackMap.time_capsules_json) || [];
        const capsules = rawCapsules.map((c) => sanitizeCapsuleForClient(c, todayKst));
        return jsonResponse({
          settings,
          posts,
          comments,
          todayPlan: todayPlanRow,
          places,
          questions,
          coupons,
          chats,
          chatReadState,
          capsules,
        });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 3. [경량 동기화 API] 게시글·댓글·채팅(수정/삭제/리액션/읽음 포함) 변경 감지
    if (url.pathname === "/api/sync" && request.method === "GET") {
      try {
        const res = await env.DB.batch([
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM posts"),
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM comments"),
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt, MAX(updated_at) AS maxUpd FROM couple_chat"),
          env.DB.prepare("SELECT key, value FROM site_settings WHERE key IN ('chat_read_state', 'chat_typing_state', 'mood_hyoni', 'mood_hini')"),
        ]);
        const postMeta = res[0]?.results?.[0] || {};
        const commMeta = res[1]?.results?.[0] || {};
        const chatMeta = res[2]?.results?.[0] || {};
        const kv = {};
        for (const row of (res[3]?.results || [])) kv[row.key] = row.value;
        let chatReadState = {};
        let chatTypingState = {};
        try { if (kv.chat_read_state) chatReadState = JSON.parse(kv.chat_read_state); } catch (_) {}
        try { if (kv.chat_typing_state) chatTypingState = JSON.parse(kv.chat_typing_state); } catch (_) {}
        return jsonResponse({
          latestPostId: Number(postMeta.maxId || 0),
          postCount: Number(postMeta.cnt || 0),
          latestCommentId: Number(commMeta.maxId || 0),
          commentCount: Number(commMeta.cnt || 0),
          latestChatId: Number(chatMeta.maxId || 0),
          chatCount: Number(chatMeta.cnt || 0),
          chatUpdatedAt: String(chatMeta.maxUpd || ""),
          chatReadState,
          chatTypingState,
          mood_hyoni: kv.mood_hyoni || "",
          mood_hini: kv.mood_hini || "",
        });
      } catch (e) {
        return jsonResponse({
          latestPostId: 0, postCount: 0, latestCommentId: 0, commentCount: 0,
          latestChatId: 0, chatCount: 0, chatUpdatedAt: "", chatReadState: {},
        });
      }
    }

    // 4. [실시간 커플 대화(채팅) API] /api/chat
    if (url.pathname === "/api/chat" && request.method === "GET") {
      try {
        const afterId = parseInt(url.searchParams.get("afterId") || "0", 10);
        const beforeId = parseInt(url.searchParams.get("beforeId") || "0", 10);
        let results = [];
        if (afterId > 0) {
          const r = await env.DB.prepare("SELECT * FROM couple_chat WHERE id > ? ORDER BY id ASC LIMIT 100").bind(afterId).all();
          results = r.results || [];
        } else if (beforeId > 0) {
          const r = await env.DB.prepare("SELECT * FROM couple_chat WHERE id < ? ORDER BY id DESC LIMIT 40").bind(beforeId).all();
          results = (r.results || []).reverse();
        } else {
          const r = await env.DB.prepare("SELECT * FROM couple_chat ORDER BY id DESC LIMIT 80").all();
          results = (r.results || []).reverse();
        }
        return jsonResponse(results);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        let sender = "우리";
        let message = "";
        let imageUrl = "";
        let replyToId = 0;
        let replyPreview = "";
        const ct = request.headers.get("Content-Type") || "";

        if (ct.includes("multipart/form-data")) {
          const fd = await request.formData();
          sender = String(fd.get("sender") || "우리").trim();
          message = String(fd.get("message") || "").trim();
          replyToId = parseInt(String(fd.get("reply_to_id") || "0"), 10) || 0;
          replyPreview = String(fd.get("reply_preview") || "").trim().slice(0, 120);
          const file = fd.get("image");
          if (file && typeof file === "object" && file.size > 0) {
            const check = validateImageFile(file);
            if (!check.ok) return jsonResponse({ error: check.error }, 400);
            const fileName = `chat-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
            await env.BUCKET.put(fileName, file.stream(), {
              httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
            });
            imageUrl = `/api/images/${fileName}`;
          }
        } else {
          const body = await request.json().catch(() => ({}));
          sender = String(body.sender || "우리").trim();
          message = String(body.message || "").trim();
          replyToId = parseInt(String(body.reply_to_id || "0"), 10) || 0;
          replyPreview = String(body.reply_preview || "").trim().slice(0, 120);
        }

        if (!message && !imageUrl) return jsonResponse({ error: "메시지나 사진을 입력해주세요." }, 400);
        const nowIso = new Date().toISOString();
        const res = await env.DB.prepare(
          "INSERT INTO couple_chat (sender, message, image_url, reply_to_id, reply_preview, reactions_json, is_edited, is_deleted, updated_at, created_at) VALUES (?, ?, ?, ?, ?, '{}', 0, 0, ?, ?)"
        )
          .bind(sender, message, imageUrl, replyToId, replyPreview, nowIso, nowIso)
          .run();

        const newId = res?.meta?.last_row_id || Date.now();

        // 보낸 사람의 읽음 위치를 최신 메시지로 자동 갱신
        try {
          const readState = await getSettingJson("chat_read_state", {});
          const safeState = (readState && typeof readState === "object" && !Array.isArray(readState)) ? readState : {};
          safeState[sender] = Math.max(Number(safeState[sender] || 0), Number(newId));
          await saveSettingJson("chat_read_state", safeState);
        } catch (_) {}

        await sendMobilePush(env, ctx, {
          title: `💬 ${sender}님의 새 메시지`,
          body: message || "사진을 보냈습니다 📸",
          clickUrl: `${url.origin}/?open=chat`,
          sender,
        });

        return jsonResponse({
          success: true,
          id: newId,
          sender,
          message,
          image_url: imageUrl,
          reply_to_id: replyToId,
          reply_preview: replyPreview,
          reactions_json: "{}",
          is_edited: 0,
          is_deleted: 0,
          updated_at: nowIso,
          created_at: nowIso,
        });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "PUT") {
      try {
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "").trim();
        const nowIso = new Date().toISOString();

        if (action === "typing") {
          const sender = String(body.sender || "").trim();
          const isTyping = body.isTyping !== false;
          if (!sender) return jsonResponse({ success: true });
          const typingState = await getSettingJson("chat_typing_state", {});
          const safeTyping = (typingState && typeof typingState === "object" && !Array.isArray(typingState)) ? typingState : {};
          if (isTyping) safeTyping[sender] = Date.now();
          else delete safeTyping[sender];
          await saveSettingJson("chat_typing_state", safeTyping);
          return jsonResponse({ success: true });
        }

        if (action === "read") {
          const reader = String(body.reader || "").trim();
          const lastReadId = parseInt(String(body.lastReadId || "0"), 10) || 0;
          if (!reader || lastReadId <= 0) return jsonResponse({ success: true });
          const readState = await getSettingJson("chat_read_state", {});
          const safeState = (readState && typeof readState === "object" && !Array.isArray(readState)) ? readState : {};
          if (lastReadId > Number(safeState[reader] || 0)) {
            safeState[reader] = lastReadId;
            await saveSettingJson("chat_read_state", safeState);
          }
          return jsonResponse({ success: true, chatReadState: safeState });
        }

        const id = parseInt(String(body.id || "0"), 10);
        if (!id) return jsonResponse({ error: "유효한 메시지 ID가 필요합니다." }, 400);

        if (action === "edit") {
          const newMessage = String(body.message || "").trim();
          if (!newMessage) return jsonResponse({ error: "수정할 내용을 입력해주세요." }, 400);
          await env.DB.prepare("UPDATE couple_chat SET message = ?, is_edited = 1, updated_at = ? WHERE id = ? AND COALESCE(is_deleted, 0) = 0")
            .bind(newMessage, nowIso, id)
            .run();
          return jsonResponse({ success: true, id, message: newMessage, is_edited: 1, updated_at: nowIso });
        }

        if (action === "react") {
          const emoji = String(body.emoji || "").trim().slice(0, 8);
          const sender = String(body.sender || "우리").trim();
          if (!emoji) return jsonResponse({ error: "이모지를 선택해주세요." }, 400);
          const row = await env.DB.prepare("SELECT reactions_json FROM couple_chat WHERE id = ?").bind(id).first();
          let reactions = {};
          try {
            if (row?.reactions_json) reactions = JSON.parse(row.reactions_json);
          } catch (_) { reactions = {}; }
          const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
          if (list.includes(sender)) {
            reactions[emoji] = list.filter((u) => u !== sender);
            if (reactions[emoji].length === 0) delete reactions[emoji];
          } else {
            reactions[emoji] = [...list, sender];
          }
          const rJson = JSON.stringify(reactions);
          await env.DB.prepare("UPDATE couple_chat SET reactions_json = ?, updated_at = ? WHERE id = ?")
            .bind(rJson, nowIso, id)
            .run();
          return jsonResponse({ success: true, id, reactions_json: rJson, updated_at: nowIso });
        }

        return jsonResponse({ error: "지원하지 않는 요청입니다." }, 400);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const nowIso = new Date().toISOString();
        const row = await env.DB.prepare("SELECT image_url FROM couple_chat WHERE id = ?").bind(id).first();
        if (row?.image_url) await deleteR2ByUrl(row.image_url);
        // 소프트 삭제: 대화 맥락이 끊기지 않도록 말풍선 자리에 '삭제된 메시지입니다' 유지
        await env.DB.prepare("UPDATE couple_chat SET message = '', image_url = '', is_deleted = 1, updated_at = ? WHERE id = ?")
          .bind(nowIso, id)
          .run();
        return jsonResponse({ success: true, id, is_deleted: 1, updated_at: nowIso });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 5. [브라우저 Web Push 구독 & 테스트 API]
    if (url.pathname === "/api/push/vapid-public-key" && request.method === "GET") {
      try {
        const vapid = await getOrCreateVapidKeys(env);
        const cntRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions").first().catch(() => ({ cnt: 0 }));
        return jsonResponse({ publicKey: vapid.publicKey, subscribedCount: Number(cntRow?.cnt || 0) });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const sub = body.subscription || body;
        const endpoint = String(sub?.endpoint || "").trim();
        const p256dh = String(sub?.keys?.p256dh || "").trim();
        const auth = String(sub?.keys?.auth || "").trim();
        const role = normalizePushRole(body.userName || body.role || "");
        if (!endpoint || !p256dh || !auth) {
          return jsonResponse({ error: "유효한 푸시 구독 정보가 아닙니다." }, 400);
        }
        const ua = String(request.headers.get("User-Agent") || "").slice(0, 180);
        const nowIso = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (user_role, endpoint, p256dh, auth, user_agent, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET user_role = excluded.user_role, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`
        )
          .bind(role, endpoint, p256dh, auth, ua, nowIso)
          .run();
        return jsonResponse({ success: true, role });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/unsubscribe" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const endpoint = String(body.endpoint || "").trim();
        if (endpoint) {
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/test" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const mode = body.mode === "ntfy" ? "ntfy" : "webpush";
      const results = await sendMobilePush(env, ctx, {
        title: "Our Secret Space 💖",
        body: mode === "ntfy" ? "백업 ntfy 푸시 테스트 성공!" : "브라우저 자체 푸시 알람 연결 성공! 🔔",
        clickUrl: url.origin,
        testAll: true,
        mode,
      });
      const list = Array.isArray(results) ? results : [];
      if (list.length === 0) {
        return jsonResponse({
          error: mode === "ntfy"
            ? "먼저 백업용 ntfy 토픽을 입력하고 저장해주세요."
            : "먼저 위 [이 기기 푸시 켜기] 버튼을 눌러 이 브라우저를 구독 등록해 주세요.",
        }, 400);
      }
      const failed = list.filter((r) => !r.ok);
      const succeeded = list.filter((r) => r.ok);
      if (succeeded.length === 0) {
        return jsonResponse({ error: `발송 실패: ${failed[0]?.error || "알 수 없는 오류"}`, results: list }, 400);
      }
      return jsonResponse({
        success: true,
        mode,
        sentCount: succeeded.length,
        sentTopics: succeeded.map((r) => r.topic).filter(Boolean),
        failed,
      });
    }

    // 6. [기존 대용량 R2 이미지 제자리 최적화 API] /api/admin/optimize-image
    if (url.pathname === "/api/admin/optimize-image" && request.method === "POST") {
      try {
        const fd = await request.formData();
        const targetUrl = String(fd.get("targetUrl") || "").trim();
        const file = fd.get("image");
        if (!targetUrl.startsWith("/api/images/")) {
          return jsonResponse({ error: "유효한 내부 이미지 경로가 아닙니다." }, 400);
        }
        const check = validateImageFile(file);
        if (!check.ok) return jsonResponse({ error: check.error }, 400);

        const fileName = decodeURIComponent(targetUrl.replace("/api/images/", "").split("?")[0]);
        if (!fileName || fileName.includes("..")) {
          return jsonResponse({ error: "잘못된 파일명입니다." }, 400);
        }

        await env.BUCKET.put(fileName, file.stream(), {
          httpMetadata: {
            contentType: check.mime,
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
        // 엣지 캐시 무효화하여 다음 조회 시 압축된 파일이 즉시 서빙되도록 함
        const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(fileName)}`, { method: "GET" });
        await caches.default.delete(cacheKey);

        return jsonResponse({ success: true, fileName, newSize: file.size });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 7. [설정 API] (내부 대용량 백업 키 제외하여 경량화)
    if (url.pathname === "/api/settings" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT key, value FROM site_settings").all();
        const settings = {};
        (results || []).forEach((r) => {
          if (!INTERNAL_SETTING_KEYS.has(r.key)) settings[r.key] = r.value;
        });
        return jsonResponse(settings);
      } catch (e) {
        return jsonResponse({});
      }
    }

    if (url.pathname === "/api/settings" && request.method === "POST") {
      try {
        const { key, value } = await request.json();
        if (!key) return jsonResponse({ error: "설정 키가 필요합니다." }, 400);

        if (key === "banner_images") {
          try {
            const prevRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'banner_images'").first();
            const prevList = prevRow?.value ? JSON.parse(prevRow.value) : [];
            const nextList = typeof value === "string" ? JSON.parse(value) : [];
            if (Array.isArray(prevList) && Array.isArray(nextList)) {
              const nextSet = new Set(nextList);
              for (const oldUrl of prevList) {
                if (!nextSet.has(oldUrl)) await deleteR2ByUrl(oldUrl);
              }
            }
          } catch (e) {}
        }

        await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
          .bind(key, value, value)
          .run();
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 8. [파일 업로드 API] 배경, 프로필 교체
    if (url.pathname === "/api/admin/site-image" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const key = String(formData.get("key") || "").trim();
        const file = formData.get("image");
        if (!key) return jsonResponse({ error: "이미지 키가 필요합니다." }, 400);

        const check = validateImageFile(file);
        if (!check.ok) return jsonResponse({ error: check.error }, 400);

        if (key !== "banner_add") {
          try {
            const oldRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first();
            if (oldRow?.value) await deleteR2ByUrl(oldRow.value);
          } catch (e) {}
        }

        const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "");
        const fileName = `site-${safeKey}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${check.ext}`;
        await env.BUCKET.put(fileName, file.stream(), {
          httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
        });

        const fileUrl = `/api/images/${fileName}`;
        if (key !== "banner_add") {
          await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
            .bind(key, fileUrl, fileUrl)
            .run();
        }
        return jsonResponse({ success: true, imageUrl: fileUrl });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 9. [게시글 & 캘린더 다이어리 API]
    if (url.pathname === "/api/posts" && request.method === "GET") {
      try {
        const limit = parseInt(url.searchParams.get("limit") || "0", 10);
        const offset = parseInt(url.searchParams.get("offset") || "0", 10);
        if (limit > 0) {
          const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY id DESC LIMIT ? OFFSET ?")
            .bind(Math.min(limit, 200), Math.max(offset, 0))
            .all();
          return jsonResponse(results || []);
        }
        const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY id DESC").all();
        return jsonResponse(results || []);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const author = formData.get("author") || "익명";
        const username = formData.get("username") || "ourlove";
        const title = formData.get("title") || "무제";
        const category = formData.get("category") || "일상";
        const dateStr = formData.get("date") || "";
        const exactTime = formData.get("exactTime") || "";
        const createdAt = formData.get("createdAt") || new Date().toISOString();
        const content = formData.get("content") || "";

        const rawFiles = [...formData.getAll("images"), ...formData.getAll("image")];
        const validFiles = rawFiles.filter((f) => f && typeof f === "object" && f.size > 0);

        const fileUrls = [];
        for (const file of validFiles) {
          const check = validateImageFile(file);
          if (!check.ok) return jsonResponse({ error: check.error }, 400);
          const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
          await env.BUCKET.put(fileName, file.stream(), {
            httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
          });
          fileUrls.push(`/api/images/${fileName}`);
        }

        const finalImageUrl = fileUrls.length === 1 ? fileUrls[0] : fileUrls.length > 1 ? JSON.stringify(fileUrls) : "";
        const authorMeta = `${author}|${username}|${title}|${category}|${dateStr}|${exactTime}|${createdAt}`;
        const postInsertRes = await env.DB.prepare("INSERT INTO posts (author, content, image_url) VALUES (?, ?, ?)")
          .bind(authorMeta, content, finalImageUrl)
          .run();
        const newPostId = postInsertRes?.meta?.last_row_id || 0;

        await sendMobilePush(env, ctx, {
          title: `💌 ${author}님의 새 ${category}`,
          body: String(title),
          clickUrl: newPostId ? `${url.origin}/?open=post&id=${newPostId}` : url.origin,
          sender: String(author),
        });

        return jsonResponse({ success: true, id: newPostId, imageUrl: finalImageUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "PUT") {
      try {
        const formData = await request.formData();
        const id = formData.get("id");
        const title = formData.get("title") || "무제";
        const category = formData.get("category") || "일상";
        const content = formData.get("content") || "";
        const dateStr = formData.get("date") || "";
        const exactTime = formData.get("exactTime") || "";
        const createdAt = formData.get("createdAt") || new Date().toISOString();
        const authorMeta = formData.get("authorMeta");
        const keepImage = formData.get("keepImage") || "";

        const rawFiles = [...formData.getAll("images"), ...formData.getAll("image")];
        const validFiles = rawFiles.filter((f) => f && typeof f === "object" && f.size > 0);

        let finalImageUrl = keepImage;
        if (validFiles.length > 0) {
          const newUrls = [];
          for (const file of validFiles) {
            const check = validateImageFile(file);
            if (!check.ok) return jsonResponse({ error: check.error }, 400);
            const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
            await env.BUCKET.put(fileName, file.stream(), {
              httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
            });
            newUrls.push(`/api/images/${fileName}`);
          }
          if (keepImage) {
            const trimmed = String(keepImage).trim();
            if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
              try {
                for (const u of JSON.parse(trimmed)) await deleteR2ByUrl(u);
              } catch (e) {}
            } else {
              await deleteR2ByUrl(trimmed);
            }
          }
          finalImageUrl = newUrls.length === 1 ? newUrls[0] : JSON.stringify(newUrls);
        }

        const newAuthorMeta = `${authorMeta}|${title}|${category}|${dateStr}|${exactTime}|${createdAt}`;
        await env.DB.prepare("UPDATE posts SET author = ?, content = ?, image_url = ? WHERE id = ?")
          .bind(newAuthorMeta, content, finalImageUrl, id)
          .run();

        return jsonResponse({ success: true, imageUrl: finalImageUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const post = await env.DB.prepare("SELECT image_url FROM posts WHERE id = ?").bind(id).first();
        if (post && post.image_url) {
          const rawUrl = post.image_url.trim();
          if (rawUrl.startsWith("[") && rawUrl.endsWith("]")) {
            try {
              for (const u of JSON.parse(rawUrl)) await deleteR2ByUrl(String(u));
            } catch (e) {}
          } else {
            await deleteR2ByUrl(rawUrl);
          }
        }
        await env.DB.batch([
          env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id),
          env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(id),
        ]);
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 10. [댓글 API]
    if (url.pathname === "/api/comments" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM comments ORDER BY id ASC").all();
        return jsonResponse(results || []);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/comments" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const pId = parseInt(reqData.postId || reqData.post_id || 0, 10);
        const author = String(reqData.author || "우리").trim();
        const username = String(reqData.username || (author === "효니" ? "hyoni" : author === "히니" ? "hini" : "ourlove")).trim();
        const content = String(reqData.content || "").trim();
        const commentTime = reqData.exactTime || reqData.created_at || new Date().toISOString();

        if (!pId) return jsonResponse({ error: "게시글 번호(postId)가 유효하지 않습니다." }, 400);
        if (!content) return jsonResponse({ error: "댓글 내용을 입력해 주세요." }, 400);

        let insertRes = null;
        try {
          insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, username, content, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(pId, author, username, content, commentTime)
            .run();
        } catch (colErr1) {
          try {
            insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, username, content) VALUES (?, ?, ?, ?)")
              .bind(pId, author, username, `${content}__time:${commentTime}__`)
              .run();
          } catch (colErr2) {
            try {
              insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, content, created_at) VALUES (?, ?, ?, ?)")
                .bind(pId, author, content, commentTime)
                .run();
            } catch (colErr3) {
              insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, content) VALUES (?, ?, ?)")
                .bind(pId, author, `${content}__time:${commentTime}__`)
                .run();
            }
          }
        }

        const newId = insertRes?.meta?.last_row_id || Date.now();
        await sendMobilePush(env, ctx, {
          title: `💬 ${author}님의 새 댓글`,
          body: content,
          clickUrl: `${url.origin}/?open=post&id=${pId}`,
          sender: author,
        });

        return jsonResponse({
          success: true,
          comment: {
            id: newId,
            post_id: pId,
            author,
            username,
            content,
            created_at: commentTime,
          },
        }, 200);
      } catch (e) {
        return jsonResponse({ error: `댓글 저장 오류: ${e.message}` }, 500);
      }
    }

    if (url.pathname === "/api/comments" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 11. [커플 Q&A API]
    if (url.pathname === "/api/questions" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_questions ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_questions_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_questions_json", []));
      }
    }

    if (url.pathname === "/api/questions" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const action = reqData.action || "create";

        if (action === "answer") {
          const qId = parseInt(reqData.id, 10);
          const author = String(reqData.author || "").trim();
          const answer = String(reqData.answer || "").trim();
          const answerTime = new Date().toISOString();

          try {
            if (author === "효니" || author.includes("효")) {
              await env.DB.prepare("UPDATE couple_questions SET answer_hyoni = ?, answered_at_hyoni = ? WHERE id = ?")
                .bind(answer, answerTime, qId)
                .run();
            } else {
              await env.DB.prepare("UPDATE couple_questions SET answer_hini = ?, answered_at_hini = ? WHERE id = ?")
                .bind(answer, answerTime, qId)
                .run();
            }
          } catch (dbErr) {}

          const list = await getSettingJson("couple_questions_json", []);
          const target = list.find((item) => Number(item.id) === qId);
          if (target) {
            if (author === "효니" || author.includes("효")) {
              target.answer_hyoni = answer;
              target.answered_at_hyoni = answerTime;
            } else {
              target.answer_hini = answer;
              target.answered_at_hini = answerTime;
            }
            await saveSettingJson("couple_questions_json", list);
          }
          return jsonResponse({ success: true, action: "answered" });
        }

        const question = String(reqData.question || "").trim();
        const category = String(reqData.category || "일상").trim();
        const createdBy = String(reqData.createdBy || reqData.created_by || reqData.author || "우리").trim();
        const nowIso = new Date().toISOString();
        if (!question) return jsonResponse({ error: "질문 내용을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare("INSERT INTO couple_questions (question, category, created_by, created_at) VALUES (?, ?, ?, ?)")
            .bind(question, category, createdBy, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_questions_json", []);
        list.unshift({
          id: newId, question, category, created_by: createdBy,
          answer_hyoni: "", answer_hini: "", answered_at_hyoni: "", answered_at_hini: "", created_at: nowIso,
        });
        await saveSettingJson("couple_questions_json", list);
        return jsonResponse({ success: true, id: newId, question }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/questions" && request.method === "PUT") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const qId = parseInt(reqData.id, 10);
        const question = String(reqData.question || "").trim();
        const category = String(reqData.category || "일상").trim();
        if (!qId || !question) return jsonResponse({ error: "유효한 질문 정보를 입력하세요." }, 400);

        try {
          await env.DB.prepare("UPDATE couple_questions SET question = ?, category = ? WHERE id = ?").bind(question, category, qId).run();
        } catch (dbErr) {}
        const list = await getSettingJson("couple_questions_json", []);
        const target = list.find((item) => Number(item.id) === qId);
        if (target) {
          target.question = question;
          target.category = category;
          await saveSettingJson("couple_questions_json", list);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/questions" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const qId = parseInt(id, 10);
        try {
          await env.DB.prepare("DELETE FROM couple_questions WHERE id = ?").bind(qId).run();
        } catch (dbErr) {}
        const list = await getSettingJson("couple_questions_json", []);
        await saveSettingJson("couple_questions_json", list.filter((item) => Number(item.id) !== qId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 12. [데이트 장소 API]
    if (url.pathname === "/api/places" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_places ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_places_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_places_json", []));
      }
    }

    if (url.pathname === "/api/places" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const name = String(reqData.name || "").trim();
        const category = String(reqData.category || "맛집").trim();
        const address = String(reqData.address || "").trim();
        let naverMapUrl = String(reqData.naver_map_url || reqData.naverMapUrl || "").trim();
        if (!naverMapUrl && name) naverMapUrl = `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
        const notes = String(reqData.notes || "").trim();
        const author = String(reqData.author || "우리").trim();
        const visited = reqData.visited ? 1 : 0;
        const rating = parseInt(reqData.rating || 5, 10);
        const nowIso = new Date().toISOString();
        if (!name) return jsonResponse({ error: "장소 또는 하고 싶은 일의 이름을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO couple_places (name, category, address, naver_map_url, notes, author, visited, rating, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
            .bind(name, category, address, naverMapUrl, notes, author, visited, rating, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_places_json", []);
        list.unshift({ id: newId, name, category, address, naver_map_url: naverMapUrl, notes, author, visited, rating, created_at: nowIso });
        await saveSettingJson("couple_places_json", list);
        return jsonResponse({ success: true, id: newId, naver_map_url: naverMapUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/places" && request.method === "PUT") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const pId = parseInt(reqData.id, 10);
        if (!pId) return jsonResponse({ error: "유효한 장소 ID가 필요합니다." }, 400);

        if (reqData.toggleVisited !== undefined) {
          const visitedVal = reqData.visited ? 1 : 0;
          try {
            await env.DB.prepare("UPDATE couple_places SET visited = ? WHERE id = ?").bind(visitedVal, pId).run();
          } catch (e) {}
          const list = await getSettingJson("couple_places_json", []);
          const target = list.find((item) => Number(item.id) === pId);
          if (target) {
            target.visited = visitedVal;
            await saveSettingJson("couple_places_json", list);
          }
          return jsonResponse({ success: true, visited: visitedVal });
        }

        const name = String(reqData.name || "").trim();
        const category = String(reqData.category || "맛집").trim();
        const address = String(reqData.address || "").trim();
        let naverMapUrl = String(reqData.naver_map_url || reqData.naverMapUrl || "").trim();
        if (!naverMapUrl && name) naverMapUrl = `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
        const notes = String(reqData.notes || "").trim();
        const visited = reqData.visited ? 1 : 0;
        const rating = parseInt(reqData.rating || 5, 10);

        try {
          await env.DB.prepare(
            "UPDATE couple_places SET name = ?, category = ?, address = ?, naver_map_url = ?, notes = ?, visited = ?, rating = ? WHERE id = ?"
          )
            .bind(name, category, address, naverMapUrl, notes, visited, rating, pId)
            .run();
        } catch (e) {}
        const list = await getSettingJson("couple_places_json", []);
        const target = list.find((item) => Number(item.id) === pId);
        if (target) {
          Object.assign(target, { name, category, address, naver_map_url: naverMapUrl, notes, visited, rating });
          await saveSettingJson("couple_places_json", list);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/places" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const pId = parseInt(id, 10);
        try {
          await env.DB.prepare("DELETE FROM couple_places WHERE id = ?").bind(pId).run();
        } catch (e) {}
        const list = await getSettingJson("couple_places_json", []);
        await saveSettingJson("couple_places_json", list.filter((item) => Number(item.id) !== pId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 13. [하루 일정 & 챙길 물품 API]
    if (url.pathname === "/api/planner" && request.method === "GET") {
      try {
        const reqDate = url.searchParams.get("date");
        if (reqDate) {
          const row = await env.DB.prepare("SELECT * FROM daily_planner WHERE plan_date = ?").bind(reqDate).first();
          if (row) return jsonResponse(row);
          const allPlans = await getSettingJson("daily_planner_json", {});
          return jsonResponse(allPlans[reqDate] || { plan_date: reqDate, timetable_json: "[]", packing_items_json: "[]", notes: "" });
        } else {
          const { results } = await env.DB.prepare("SELECT * FROM daily_planner ORDER BY plan_date DESC").all();
          if (results && results.length > 0) return jsonResponse(results);
          return jsonResponse(Object.values(await getSettingJson("daily_planner_json", {})));
        }
      } catch (e) {
        const reqDate = url.searchParams.get("date");
        const allPlans = await getSettingJson("daily_planner_json", {});
        if (reqDate) return jsonResponse(allPlans[reqDate] || { plan_date: reqDate, timetable_json: "[]", packing_items_json: "[]", notes: "" });
        return jsonResponse(Object.values(allPlans));
      }
    }

    if (url.pathname === "/api/planner" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const planDate = String(reqData.plan_date || reqData.planDate || new Date().toISOString().split("T")[0]).trim();
        const title = String(reqData.title || `${planDate} 데이트 계획`).trim();
        const timetableJson = typeof reqData.timetable_json === "string" ? reqData.timetable_json : JSON.stringify(reqData.timetable || []);
        const packingJson = typeof reqData.packing_items_json === "string" ? reqData.packing_items_json : JSON.stringify(reqData.packing_items || []);
        const notes = String(reqData.notes || "").trim();
        const nowIso = new Date().toISOString();

        try {
          await env.DB.prepare(`
            INSERT INTO daily_planner (plan_date, title, timetable_json, packing_items_json, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(plan_date) DO UPDATE SET
              title = excluded.title,
              timetable_json = excluded.timetable_json,
              packing_items_json = excluded.packing_items_json,
              notes = excluded.notes,
              updated_at = excluded.updated_at
          `)
            .bind(planDate, title, timetableJson, packingJson, notes, nowIso, nowIso)
            .run();
        } catch (dbErr) {}

        const allPlans = await getSettingJson("daily_planner_json", {});
        allPlans[planDate] = { plan_date: planDate, title, timetable_json: timetableJson, packing_items_json: packingJson, notes, updated_at: nowIso };
        await saveSettingJson("daily_planner_json", allPlans);
        return jsonResponse({ success: true, plan_date: planDate }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/planner" && request.method === "DELETE") {
      try {
        const { date } = await request.json();
        if (date) {
          try { await env.DB.prepare("DELETE FROM daily_planner WHERE plan_date = ?").bind(date).run(); } catch (e) {}
          const allPlans = await getSettingJson("daily_planner_json", {});
          delete allPlans[date];
          await saveSettingJson("daily_planner_json", allPlans);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14. [사랑의 커플 쿠폰북 API]
    if (url.pathname === "/api/coupons" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_coupons ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_coupons_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_coupons_json", []));
      }
    }

    if (url.pathname === "/api/coupons" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const action = reqData.action || "create";

        if (action === "use") {
          const cId = parseInt(reqData.id, 10);
          const usedAt = new Date().toISOString();
          try {
            await env.DB.prepare("UPDATE couple_coupons SET status = 'used', used_at = ? WHERE id = ?").bind(usedAt, cId).run();
          } catch (e) {}
          const list = await getSettingJson("couple_coupons_json", []);
          const target = list.find((item) => Number(item.id) === cId);
          if (target) {
            target.status = "used";
            target.used_at = usedAt;
            await saveSettingJson("couple_coupons_json", list);
          }
          return jsonResponse({ success: true, status: "used", used_at: usedAt });
        }

        const title = String(reqData.title || "").trim();
        const description = String(reqData.description || "").trim();
        const issuer = String(reqData.issuer || "효니").trim();
        const receiver = String(reqData.receiver || (issuer === "효니" ? "히니" : "효니")).trim();
        const nowIso = new Date().toISOString();
        if (!title) return jsonResponse({ error: "쿠폰 이름을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO couple_coupons (title, description, issuer, receiver, status, created_at) VALUES (?, ?, ?, ?, 'available', ?)"
          )
            .bind(title, description, issuer, receiver, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (e) {}

        const list = await getSettingJson("couple_coupons_json", []);
        list.unshift({ id: newId, title, description, issuer, receiver, status: "available", used_at: "", created_at: nowIso });
        await saveSettingJson("couple_coupons_json", list);
        return jsonResponse({ success: true, id: newId }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/coupons" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const cId = parseInt(id, 10);
        try { await env.DB.prepare("DELETE FROM couple_coupons WHERE id = ?").bind(cId).run(); } catch (e) {}
        const list = await getSettingJson("couple_coupons_json", []);
        await saveSettingJson("couple_coupons_json", list.filter((item) => Number(item.id) !== cId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14.5 [타임캡슐 편지 API] /api/capsules (개봉일 전까지 서버에서 내용 잠금)
    if (url.pathname === "/api/capsules" && request.method === "GET") {
      try {
        const todayKst = getKstDateString();
        let rows = [];
        try {
          const r = await env.DB.prepare("SELECT * FROM time_capsules ORDER BY unlock_date ASC, id DESC").all();
          rows = r.results || [];
        } catch (_) {}
        if (!rows.length) rows = await getSettingJson("time_capsules_json", []);
        return jsonResponse(rows.map((c) => sanitizeCapsuleForClient(c, todayKst)));
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/capsules" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "create").trim();
        const todayKst = getKstDateString();

        if (action === "open") {
          const cId = parseInt(body.id, 10);
          let target = null;
          try {
            target = await env.DB.prepare("SELECT * FROM time_capsules WHERE id = ?").bind(cId).first();
          } catch (_) {}
          const list = await getSettingJson("time_capsules_json", []);
          if (!target) target = list.find((x) => Number(x.id) === cId);
          if (!target) return jsonResponse({ error: "타임캡슐을 찾을 수 없습니다." }, 404);
          if (String(target.unlock_date || "") > todayKst) {
            return jsonResponse({ error: `${target.unlock_date} 자정부터 개봉할 수 있어요 🔒` }, 403);
          }
          try {
            await env.DB.prepare("UPDATE time_capsules SET is_opened = 1 WHERE id = ?").bind(cId).run();
          } catch (_) {}
          const item = list.find((x) => Number(x.id) === cId);
          if (item) {
            item.is_opened = 1;
            await saveSettingJson("time_capsules_json", list);
          }
          return jsonResponse({ success: true, capsule: { ...target, is_opened: 1, locked: false } });
        }

        const title = String(body.title || "").trim();
        const content = String(body.content || "").trim();
        const sender = String(body.sender || "우리").trim();
        const receiver = String(body.receiver || (sender.includes("효") ? "히니" : "효니")).trim();
        const unlockDate = String(body.unlock_date || "").trim();
        if (!title || !content || !/^\d{4}-\d{2}-\d{2}$/.test(unlockDate)) {
          return jsonResponse({ error: "제목, 편지 내용, 개봉 날짜를 모두 입력해주세요." }, 400);
        }
        const nowIso = new Date().toISOString();
        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO time_capsules (title, content, sender, receiver, unlock_date, is_opened, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
          )
            .bind(title, content, sender, receiver, unlockDate, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (_) {}
        const record = { id: newId, title, content, sender, receiver, unlock_date: unlockDate, is_opened: 0, created_at: nowIso };
        const list = await getSettingJson("time_capsules_json", []);
        list.unshift(record);
        await saveSettingJson("time_capsules_json", list);

        await sendMobilePush(env, ctx, {
          title: `⏳ ${sender}님이 타임캡슐 편지를 봉인했어요`,
          body: `"${title}" · ${unlockDate}에 열립니다 💌`,
          clickUrl: `${url.origin}/?open=capsules`,
          sender,
        });
        return jsonResponse({ success: true, capsule: sanitizeCapsuleForClient(record, todayKst) });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/capsules" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const cId = parseInt(id, 10);
        try { await env.DB.prepare("DELETE FROM time_capsules WHERE id = ?").bind(cId).run(); } catch (_) {}
        const list = await getSettingJson("time_capsules_json", []);
        await saveSettingJson("time_capsules_json", list.filter((x) => Number(x.id) !== cId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14.6 [기념일 자동 알림 미리보기 / 수동 실행 API]
    if (url.pathname === "/api/push/cron-preview" && request.method === "POST") {
      try {
        const summary = await runDailyAnniversaryCheck(env, ctx, url.origin, true);
        return jsonResponse({ success: true, ...summary });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 15. [R2 미디어 서빙 - Cloudflare Edge Cache + ETag/304]
    if (url.pathname.startsWith("/api/images/") && request.method === "GET") {
      const fileName = decodeURIComponent(url.pathname.replace("/api/images/", ""));
      if (!fileName || fileName.includes("..")) return new Response("Invalid file", { status: 400 });

      const cache = caches.default;
      const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(fileName)}`, { method: "GET" });
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const ifNoneMatch = request.headers.get("If-None-Match");
        if (ifNoneMatch && cachedRes.headers.get("etag") === ifNoneMatch) {
          return new Response(null, { status: 304, headers: cachedRes.headers });
        }
        return cachedRes;
      }

      const object = await env.BUCKET.get(fileName);
      if (!object) return new Response("Not found", { status: 404 });

      const ifNoneMatch = request.headers.get("If-None-Match");
      if (ifNoneMatch && object.httpEtag === ifNoneMatch) {
        return new Response(null, {
          status: 304,
          headers: { etag: object.httpEtag, "Cache-Control": "public, max-age=31536000, immutable" },
        });
      }

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      if (!headers.get("Content-Type")) headers.set("Content-Type", "application/octet-stream");
      headers.set("etag", object.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      headers.set("X-Content-Type-Options", "nosniff");

      const response = new Response(object.body, { headers });
      if (ctx && typeof ctx.waitUntil === "function") {
        const cacheHeaders = new Headers(headers);
        cacheHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
        ctx.waitUntil(cache.put(cacheKey, new Response(response.clone().body, { headers: cacheHeaders })));
      }
      return response;
    }

    return jsonResponse({ error: "Not found" }, 404);
  },

  async scheduled(event, env, ctx) {
    const origin = String(env.ALLOWED_ORIGIN || "https://uncommonweneed.shop").replace(/\/+$/, "");
    ctx.waitUntil(runDailyAnniversaryCheck(env, ctx, origin, false));
  },
};/**
 * Our Secret Space - Cloudflare Workers Backend API (v4.0: Cron Anniversary Push, Time Capsules, Mood Sync, Typing Indicator, D1 Indexes)
 * Domain: https://uncommonweneed.shop
 *
 * 필수 Secret:
 *   npx wrangler secret put admin_key
 * 선택 Secret:
 *   npx wrangler secret put SESSION_SECRET
 */

const SESSION_COOKIE_NAME = "our_space_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30일
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

const ALLOWED_IMAGE_MIMES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const ALLOWED_ORIGINS = new Set([
  "https://uncommonweneed.shop",
  "https://www.uncommonweneed.shop",
]);

// Worker 인스턴스당 1회만 테이블 초기화 (매 GET마다 CREATE TABLE 반복 실행 제거)
let tablesInitialized = false;

async function ensureTablesOnce(env) {
  if (tablesInitialized) return;
  try {
    await env.DB.batch([
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL,
          author TEXT NOT NULL,
          username TEXT NOT NULL DEFAULT 'ourlove',
          content TEXT NOT NULL,
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_questions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          question TEXT NOT NULL,
          category TEXT DEFAULT '일상',
          created_by TEXT DEFAULT '우리',
          answer_hyoni TEXT DEFAULT '',
          answer_hini TEXT DEFAULT '',
          answered_at_hyoni TEXT DEFAULT '',
          answered_at_hini TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_places (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          category TEXT DEFAULT '맛집',
          address TEXT DEFAULT '',
          naver_map_url TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          author TEXT DEFAULT '우리',
          visited INTEGER DEFAULT 0,
          rating INTEGER DEFAULT 5,
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS daily_planner (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_date TEXT NOT NULL UNIQUE,
          title TEXT DEFAULT '',
          timetable_json TEXT DEFAULT '[]',
          packing_items_json TEXT DEFAULT '[]',
          notes TEXT DEFAULT '',
          created_at TEXT,
          updated_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_coupons (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          issuer TEXT NOT NULL,
          receiver TEXT NOT NULL,
          status TEXT DEFAULT 'available',
          used_at TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_role TEXT NOT NULL DEFAULT 'couple',
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          user_agent TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS couple_chat (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender TEXT NOT NULL,
          message TEXT DEFAULT '',
          image_url TEXT DEFAULT '',
          reply_to_id INTEGER DEFAULT 0,
          reply_preview TEXT DEFAULT '',
          reactions_json TEXT DEFAULT '{}',
          is_edited INTEGER DEFAULT 0,
          is_deleted INTEGER DEFAULT 0,
          updated_at TEXT DEFAULT '',
          created_at TEXT
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS time_capsules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          sender TEXT NOT NULL,
          receiver TEXT NOT NULL,
          unlock_date TEXT NOT NULL,
          is_opened INTEGER DEFAULT 0,
          created_at TEXT
        )
      `),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_couple_chat_created ON couple_chat(created_at)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_daily_planner_date ON daily_planner(plan_date)"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_time_capsules_unlock ON time_capsules(unlock_date)"),
    ]);
    // 기존 couple_chat 테이블이 있을 경우 신규 컬럼만 안전하게 점진 마이그레이션
    const chatMigrations = [
      "ALTER TABLE couple_chat ADD COLUMN reply_to_id INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN reply_preview TEXT DEFAULT ''",
      "ALTER TABLE couple_chat ADD COLUMN reactions_json TEXT DEFAULT '{}'",
      "ALTER TABLE couple_chat ADD COLUMN is_edited INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN is_deleted INTEGER DEFAULT 0",
      "ALTER TABLE couple_chat ADD COLUMN updated_at TEXT DEFAULT ''",
    ];
    for (const sql of chatMigrations) {
      try { await env.DB.prepare(sql).run(); } catch (_) {}
    }
    tablesInitialized = true;
  } catch (e) {
    // 일부 테이블이 이미 다르거나 제약이 있어도 개별 API에서 fallback 처리
    tablesInitialized = true;
  }
}

function getAllowedOrigin(request, env, url) {
  const origin = request.headers.get("Origin");
  if (!origin) return url.origin;
  if (origin === url.origin) return origin;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN) return origin;
  if (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")) {
    return origin;
  }
  return null;
}

function getSecurityHeaders(allowedOrigin) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  if (allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }
  return headers;
}

function base64UrlEncode(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecodeToString(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

async function timingSafeStringEqual(a, b) {
  const [hashA, hashB] = await Promise.all([sha256Bytes(String(a)), sha256Bytes(String(b))]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i++) diff |= hashA[i] ^ hashB[i];
  return diff === 0;
}

async function hmacSign(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64UrlEncode(sig);
}

async function createSessionToken(secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({ iat: now, exp: now + SESSION_MAX_AGE, v: 1 });
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(payload));
  const sig = await hmacSign(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== "string" || !token.includes(".")) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  const expectedSig = await hmacSign(payloadB64, secret);
  if (!(await timingSafeStringEqual(sig, expectedSig))) return false;
  try {
    const payload = JSON.parse(base64UrlDecodeToString(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    return typeof payload.exp === "number" && payload.exp > now;
  } catch (e) {
    return false;
  }
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const c of cookieHeader.split(";")) {
    const idx = c.indexOf("=");
    if (idx === -1) continue;
    if (c.slice(0, idx).trim() === name) return c.slice(idx + 1).trim();
  }
  return "";
}

function buildSessionCookie(token, isHttps, maxAge = SESSION_MAX_AGE) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function getAdminKey(env) {
  return String(env.admin_key || env.ADMIN_KEY || "").trim();
}

function getSessionSecret(env, adminKey) {
  return String(env.SESSION_SECRET || env.session_secret || `our-secret-space:${adminKey}`);
}

function validateImageFile(file) {
  if (!file || typeof file !== "object" || !file.size) {
    return { ok: false, error: "유효한 이미지 파일이 아닙니다." };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "이미지 크기는 10MB 이하만 업로드할 수 있습니다." };
  }
  const mime = String(file.type || "").toLowerCase();
  const ext = ALLOWED_IMAGE_MIMES[mime];
  if (!ext) {
    return { ok: false, error: "JPG, PNG, WEBP, GIF, AVIF 이미지만 업로드할 수 있습니다." };
  }
  return { ok: true, mime, ext };
}

// ============================================================================
// [Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) 자체 엔진 + ntfy 백업]
// ============================================================================
function base64UrlToBytes(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(str || "").length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatUint8(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function hmacSha256Bytes(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

async function hkdfExpandBytes(prk, info, length) {
  const t1 = await hmacSha256Bytes(prk, concatUint8(info, new Uint8Array([1])));
  return t1.slice(0, length);
}

function normalizePushRole(name) {
  const s = String(name || "").trim();
  if (!s) return "couple";
  if (s === "효니" || s === "남자친구" || s.includes("효") || s.toLowerCase() === "hyoni") return "hyoni";
  if (s === "히니" || s === "여자친구" || s.includes("히") || s.includes("희") || s.toLowerCase() === "hini") return "hini";
  return "couple";
}

async function getOrCreateVapidKeys(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'webpush_vapid_keys'").first();
    if (row && row.value) {
      const parsed = JSON.parse(row.value);
      if (parsed && parsed.publicKey && parsed.privateJwk) return parsed;
    }
  } catch (_) {}

  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const publicKey = base64UrlEncode(rawPub);
  const record = { publicKey, privateJwk };
  const jsonStr = JSON.stringify(record);
  await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES ('webpush_vapid_keys', ?) ON CONFLICT(key) DO UPDATE SET value = ?")
    .bind(jsonStr, jsonStr)
    .run();
  return record;
}

async function buildVapidAuthHeader(endpointUrl, vapid) {
  const origin = new URL(endpointUrl).origin;
  const headerB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    aud: origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: "mailto:admin@uncommonweneed.shop",
  })));
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const privKey = await crypto.subtle.importKey("jwk", vapid.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sigBytes = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privKey, signingInput));
  const jwt = `${headerB64}.${payloadB64}.${base64UrlEncode(sigBytes)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

async function encryptWebPushPayload(p256dhB64, authB64, payloadStr) {
  const uaPubBytes = base64UrlToBytes(p256dhB64);
  const authSecret = base64UrlToBytes(authB64);
  const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const asKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKp.publicKey));
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, asKp.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const te = new TextEncoder();
  const prkKey = await hmacSha256Bytes(authSecret, sharedSecret);
  const keyInfo = concatUint8(te.encode("WebPush: info\0"), uaPubBytes, asPubBytes);
  const ikm = await hkdfExpandBytes(prkKey, keyInfo, 32);

  const prk = await hmacSha256Bytes(salt, ikm);
  const cek = await hkdfExpandBytes(prk, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpandBytes(prk, te.encode("Content-Encoding: nonce\0"), 12);

  const padded = concatUint8(te.encode(payloadStr), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

  const rsBytes = new Uint8Array([0, 0, 16, 0]); // 4096
  const idlen = new Uint8Array([asPubBytes.length]); // 65
  return concatUint8(salt, rsBytes, idlen, asPubBytes, ciphertext);
}

async function sendSingleWebPush(env, sub, vapid, payloadObj) {
  try {
    const authHeader = await buildVapidAuthHeader(sub.endpoint, vapid);
    const bodyBytes = await encryptWebPushPayload(sub.p256dh, sub.auth, JSON.stringify(payloadObj));
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Authorization": authHeader,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": "86400",
        "Urgency": "high",
      },
      body: bodyBytes,
    });
    if (res.status === 404 || res.status === 410) {
      // 만료된 브라우저 구독은 자동 정리
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run().catch(() => {});
      return { ok: false, status: res.status, role: sub.user_role, error: "만료된 기기 구독 자동 삭제" };
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, status: res.status, role: sub.user_role, error: errTxt.slice(0, 120) || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, role: sub.user_role };
  } catch (e) {
    return { ok: false, role: sub.user_role, error: e?.message || "전송 오류" };
  }
}

async function sendNtfyBackup(env, { title, body, clickUrl, sender = "", testAll = false }) {
  try {
    const rowsRes = await env.DB.prepare(
      "SELECT key, value FROM site_settings WHERE key IN ('push_ntfy_topic', 'push_ntfy_topic_hyoni', 'push_ntfy_topic_hini')"
    ).all().catch(() => ({ results: [] }));
    const cfg = {};
    for (const r of (rowsRes.results || [])) cfg[r.key] = String(r.value || "").trim();

    const sharedTopic = cfg.push_ntfy_topic || String(env.NTFY_TOPIC || "").trim();
    const hyoniTopic = cfg.push_ntfy_topic_hyoni || "";
    const hiniTopic = cfg.push_ntfy_topic_hini || "";

    const role = normalizePushRole(sender);
    const targetTopics = new Set();
    if (testAll) {
      if (sharedTopic) targetTopics.add(sharedTopic);
      if (hyoniTopic) targetTopics.add(hyoniTopic);
      if (hiniTopic) targetTopics.add(hiniTopic);
    } else if (role === "hyoni") {
      if (hiniTopic) targetTopics.add(hiniTopic);
      else if (sharedTopic) targetTopics.add(sharedTopic);
    } else if (role === "hini") {
      if (hyoniTopic) targetTopics.add(hyoniTopic);
      else if (sharedTopic) targetTopics.add(sharedTopic);
    } else {
      if (sharedTopic) targetTopics.add(sharedTopic);
    }
    if (targetTopics.size === 0) return [];

    return await Promise.all(Array.from(targetTopics).map(async (rawTopic) => {
      let serverUrl = "https://ntfy.sh";
      let topicName = String(rawTopic || "").trim();
      if (topicName.startsWith("http://") || topicName.startsWith("https://")) {
        try {
          const u = new URL(topicName);
          serverUrl = u.origin;
          topicName = u.pathname.replace(/^\/+/, "");
        } catch (_) {}
      }
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(topicName)) {
        return { topic: topicName, ok: false, error: "토픽 이름은 영문·숫자·-·_만 가능합니다." };
      }
      try {
        const res = await fetch(serverUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            topic: topicName,
            title: String(title || "Our Secret Space 💖"),
            message: String(body || "새로운 소식이 도착했어요!"),
            priority: 4,
            tags: ["sparkling_heart"],
            ...(clickUrl ? { click: clickUrl } : {}),
          }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          return { topic: topicName, ok: false, status: res.status, error: t.slice(0, 120) || `HTTP ${res.status}` };
        }
        return { topic: topicName, ok: true, status: res.status };
      } catch (e) {
        return { topic: topicName, ok: false, error: e?.message || "네트워크 오류" };
      }
    }));
  } catch (e) {
    return [{ ok: false, error: e?.message || "ntfy 오류" }];
  }
}

// 통합 푸시 발송: 브라우저 Web Push(기본·무료·무제한) 우선, 구독 기기 없을 때만 ntfy 백업 사용
async function sendMobilePush(env, ctx, { title, body, clickUrl, sender = "", testAll = false, mode = "webpush" }) {
  const run = async () => {
    if (mode === "ntfy") {
      return await sendNtfyBackup(env, { title, body, clickUrl, sender, testAll: true });
    }

    const senderRole = normalizePushRole(sender);
    let subs = [];
    try {
      if (testAll || senderRole === "couple") {
        const r = await env.DB.prepare("SELECT * FROM push_subscriptions").all();
        subs = r.results || [];
      } else {
        const targetRole = senderRole === "hyoni" ? "hini" : "hyoni";
        const r = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE user_role = ? OR user_role = 'couple'")
          .bind(targetRole)
          .all();
        subs = r.results || [];
      }
    } catch (_) {
      subs = [];
    }

    if (subs.length > 0) {
      const vapid = await getOrCreateVapidKeys(env);
      const payload = {
        title: String(title || "Our Secret Space 💖"),
        body: String(body || "새로운 소식이 도착했어요!"),
        url: clickUrl || "/",
      };
      return await Promise.all(subs.map((sub) => sendSingleWebPush(env, sub, vapid, payload)));
    }

    // 브라우저 푸시 구독 기기가 아직 없는 경우에만 백업 ntfy 시도 (단, webpush 전용 테스트에서는 제외)
    if (!testAll) {
      return await sendNtfyBackup(env, { title, body, clickUrl, sender, testAll: false });
    }
    return [];
  };

  if (ctx && typeof ctx.waitUntil === "function" && !testAll) {
    ctx.waitUntil(run());
    return true;
  }
  return await run();
}

function getKstDateString(offsetDays = 0) {
  const now = new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function sanitizeCapsuleForClient(c, todayKst) {
  const unlock = String(c.unlock_date || "");
  const locked = unlock > todayKst;
  return {
    id: c.id,
    title: c.title || "",
    content: locked ? "" : (c.content || ""),
    sender: c.sender || "우리",
    receiver: c.receiver || "우리",
    unlock_date: unlock,
    is_opened: Number(c.is_opened || 0),
    created_at: c.created_at || "",
    locked,
  };
}

async function runDailyAnniversaryCheck(env, ctx, baseOrigin, isManualTest = false) {
  await ensureTablesOnce(env);
  const todayKst = getKstDateString(0);
  const tomorrowKst = getKstDateString(1);
  const alerts = [];

  // 1) D-Day 기념일 (100일 단위, 1~10주년) 체크
  try {
    const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'dday_date'").first();
    if (row && row.value) {
      const startMs = Date.parse(`${row.value}T00:00:00Z`);
      const todayMs = Date.parse(`${todayKst}T00:00:00Z`);
      if (!Number.isNaN(startMs) && !Number.isNaN(todayMs)) {
        const days = Math.round((todayMs - startMs) / 86400000) + 1;
        const milestones = [100, 200, 300, 365, 500, 730, 1000, 1095, 1460, 1825];
        if (milestones.includes(days)) {
          alerts.push({ title: `🎉 오늘은 우리 만난 지 ${days}일!`, body: "소중한 기념일을 축하해요 💖", url: baseOrigin });
        } else if (milestones.includes(days + 1)) {
          alerts.push({ title: `✨ 내일은 우리 만난 지 ${days + 1}일!`, body: "다가오는 기념일을 준비해보세요 💕", url: baseOrigin });
        }
      }
    }
  } catch (_) {}

  // 2) 오늘/내일 캘린더 일정 체크
  try {
    const { results } = await env.DB.prepare("SELECT id, author FROM posts ORDER BY id DESC LIMIT 200").all();
    for (const p of (results || [])) {
      const prts = String(p.author || "").split("|");
      const title = prts[2] || "일정";
      const cat = prts[3] || "";
      const dateStr = prts[4] || "";
      if (cat !== "일정") continue;
      if (dateStr === todayKst) {
        alerts.push({ title: `📅 오늘 일정: ${title}`, body: "오늘 예정된 우리들의 약속이에요!", url: `${baseOrigin}/?open=post&id=${p.id}` });
      } else if (dateStr === tomorrowKst) {
        alerts.push({ title: `⏰ 내일 일정: ${title}`, body: "내일 데이트 준비물을 플래너에서 확인해보세요!", url: `${baseOrigin}/?open=post&id=${p.id}` });
      }
    }
  } catch (_) {}

  // 3) 오늘 개봉되는 타임캡슐 편지 체크
  try {
    const { results } = await env.DB.prepare("SELECT id, title, sender FROM time_capsules WHERE unlock_date = ? AND COALESCE(is_opened, 0) = 0")
      .bind(todayKst)
      .all();
    for (const c of (results || [])) {
      alerts.push({
        title: `⏳ 타임캡슐이 열렸어요!`,
        body: `${c.sender}님이 남긴 "${c.title}" 편지를 지금 확인해보세요 💌`,
        url: `${baseOrigin}/?open=capsules`,
      });
    }
  } catch (_) {}

  for (const a of alerts.slice(0, 5)) {
    await sendMobilePush(env, ctx, {
      title: a.title,
      body: a.body,
      clickUrl: a.url,
      testAll: true,
      mode: "webpush",
    });
  }
  return { todayKst, alertCount: alerts.length, alerts, isManualTest };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isHttps = url.protocol === "https:";
    const allowedOrigin = getAllowedOrigin(request, env, url);
    const secHeaders = getSecurityHeaders(allowedOrigin);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...secHeaders,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key, X-Requested-With",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const jsonResponse = (data, status = 200, extraHeaders = {}) => {
      return new Response(JSON.stringify(data), {
        status,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          ...secHeaders,
          ...extraHeaders,
        },
      });
    };

    // 정적 파일 서빙 (API 경로 외: index.html, manifest.json, sw.js 등)
    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) {
        const assetRes = await env.ASSETS.fetch(request);
        const newHeaders = new Headers(assetRes.headers);
        newHeaders.set("X-Content-Type-Options", "nosniff");
        newHeaders.set("X-Frame-Options", "DENY");
        newHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
        const ct = (assetRes.headers.get("Content-Type") || "").toLowerCase();
        if (url.pathname === "/sw.js") {
          newHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
          newHeaders.set("Service-Worker-Allowed", "/");
        } else if (url.pathname === "/" || url.pathname.endsWith(".html") || url.pathname === "/manifest.json" || ct.includes("text/html")) {
          // 배포 즉시 모바일/PC 브라우저에 새 버전이 바로 반영되도록 HTML 캐시 차단
          newHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
          newHeaders.set("Pragma", "no-cache");
        } else if (url.pathname === "/icon-192.png" || url.pathname === "/icon-512.png" || url.pathname === "/apple-touch-icon.png") {
          newHeaders.set("Cache-Control", url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
        } else if ((url.pathname === "/app.css" || url.pathname === "/app.js") && url.searchParams.has("v")) {
          newHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
        }
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers: newHeaders,
        });
      }
      return new Response("Not found", { status: 404 });
    }

    // Cloudflare Secret `admin_key` 확인
    const adminKey = getAdminKey(env);
    if (!adminKey) {
      return jsonResponse(
        { error: "서버에 admin_key Secret이 설정되지 않았습니다. Cloudflare 대시보드에서 admin_key를 등록해주세요." },
        500
      );
    }
    const sessionSecret = getSessionSecret(env, adminKey);

    // 1-A. [인증 API] 로그인
    if (url.pathname === "/api/login" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const inputPw = String(reqData.password || reqData.pw || reqData.admin_key || "").trim();
        if (!inputPw) return jsonResponse({ error: "비밀번호(admin_key)를 입력해주세요." }, 400);

        const isValid = await timingSafeStringEqual(inputPw, adminKey);
        if (!isValid) return jsonResponse({ error: "비밀번호가 올바르지 않습니다. 다시 입력해 주세요." }, 401);

        const token = await createSessionToken(sessionSecret);
        return jsonResponse(
          { success: true, username: "ourlove", fullName: "우리", isAdmin: true, status: "approved" },
          200,
          { "Set-Cookie": buildSessionCookie(token, isHttps) }
        );
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 1-B. [인증 API] 로그아웃
    if (url.pathname === "/api/logout" && request.method === "POST") {
      return jsonResponse({ success: true }, 200, { "Set-Cookie": buildSessionCookie("", isHttps, 0) });
    }

    // [전역 API 인증 미들웨어]
    const headerAdminKey = (request.headers.get("X-Admin-Key") || "").trim();
    const sessionCookie = getCookie(request, SESSION_COOKIE_NAME);

    let isAuthorized = false;
    if (headerAdminKey && (await timingSafeStringEqual(headerAdminKey, adminKey))) {
      isAuthorized = true;
    } else if (sessionCookie && (await verifySessionToken(sessionCookie, sessionSecret))) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      return jsonResponse({ error: "인증이 필요합니다. 다시 로그인해 주세요." }, 401);
    }

    // 1-C. [세션 확인]
    if (url.pathname === "/api/me" && request.method === "GET") {
      return jsonResponse({ authenticated: true });
    }

    await ensureTablesOnce(env);

    // 내부 백업 키(site_settings 응답 비대화 방지)
    const INTERNAL_SETTING_KEYS = new Set([
      "couple_questions_json",
      "couple_places_json",
      "daily_planner_json",
      "couple_coupons_json",
      "chat_read_state",
      "chat_typing_state",
      "time_capsules_json",
      "webpush_vapid_keys",
    ]);

    const getSettingJson = async (key, defaultVal = []) => {
      try {
        const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first();
        if (row && row.value) return JSON.parse(row.value);
      } catch (e) {}
      return defaultVal;
    };

    const saveSettingJson = async (key, data) => {
      try {
        const jsonStr = JSON.stringify(data);
        await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
          .bind(key, jsonStr, jsonStr)
          .run();
        return true;
      } catch (e) {
        return false;
      }
    };

    const deleteR2ByUrl = async (imageUrl) => {
      if (!imageUrl || typeof imageUrl !== "string" || !imageUrl.startsWith("/api/images/")) return;
      const key = imageUrl.replace("/api/images/", "").split("?")[0];
      if (!key) return;
      try {
        await env.BUCKET.delete(key);
        const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(key)}`, { method: "GET" });
        await caches.default.delete(cacheKey);
      } catch (e) {}
    };

    // 2. [초고속 통합 부트스트랩 API] 첫 화면 진입 시 7개 API 호출을 1회 D1 배치로 단축
    if (url.pathname === "/api/bootstrap" && request.method === "GET") {
      try {
        const today = url.searchParams.get("date") || new Date().toISOString().split("T")[0];
        const batchResults = await env.DB.batch([
          env.DB.prepare("SELECT key, value FROM site_settings"),
          env.DB.prepare("SELECT * FROM posts ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM comments ORDER BY id ASC"),
          env.DB.prepare("SELECT * FROM daily_planner WHERE plan_date = ?").bind(today),
          env.DB.prepare("SELECT * FROM couple_places ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_questions ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_coupons ORDER BY id DESC"),
          env.DB.prepare("SELECT * FROM couple_chat ORDER BY id DESC LIMIT 60"),
          env.DB.prepare("SELECT * FROM time_capsules ORDER BY unlock_date ASC, id DESC"),
        ]);

        const rawSettings = batchResults[0]?.results || [];
        const settings = {};
        const fallbackMap = {};
        for (const r of rawSettings) {
          if (INTERNAL_SETTING_KEYS.has(r.key)) {
            try { fallbackMap[r.key] = JSON.parse(r.value); } catch (e) {}
          } else {
            settings[r.key] = r.value;
          }
        }

        const posts = batchResults[1]?.results || [];
        const comments = batchResults[2]?.results || [];
        const todayPlanRow = (batchResults[3]?.results || [])[0] ||
          (fallbackMap.daily_planner_json && fallbackMap.daily_planner_json[today]) ||
          { plan_date: today, timetable_json: "[]", packing_items_json: "[]", notes: "" };
        const places = (batchResults[4]?.results?.length ? batchResults[4].results : fallbackMap.couple_places_json) || [];
        const questions = (batchResults[5]?.results?.length ? batchResults[5].results : fallbackMap.couple_questions_json) || [];
        const coupons = (batchResults[6]?.results?.length ? batchResults[6].results : fallbackMap.couple_coupons_json) || [];
        const chats = (batchResults[7]?.results || []).reverse();

        const chatReadState = (fallbackMap.chat_read_state && typeof fallbackMap.chat_read_state === "object")
          ? fallbackMap.chat_read_state
          : {};
        const todayKst = getKstDateString();
        const rawCapsules = (batchResults[8]?.results?.length ? batchResults[8].results : fallbackMap.time_capsules_json) || [];
        const capsules = rawCapsules.map((c) => sanitizeCapsuleForClient(c, todayKst));
        return jsonResponse({
          settings,
          posts,
          comments,
          todayPlan: todayPlanRow,
          places,
          questions,
          coupons,
          chats,
          chatReadState,
          capsules,
        });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 3. [경량 동기화 API] 게시글·댓글·채팅(수정/삭제/리액션/읽음 포함) 변경 감지
    if (url.pathname === "/api/sync" && request.method === "GET") {
      try {
        const res = await env.DB.batch([
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM posts"),
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM comments"),
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt, MAX(updated_at) AS maxUpd FROM couple_chat"),
          env.DB.prepare("SELECT key, value FROM site_settings WHERE key IN ('chat_read_state', 'chat_typing_state', 'mood_hyoni', 'mood_hini')"),
        ]);
        const postMeta = res[0]?.results?.[0] || {};
        const commMeta = res[1]?.results?.[0] || {};
        const chatMeta = res[2]?.results?.[0] || {};
        const kv = {};
        for (const row of (res[3]?.results || [])) kv[row.key] = row.value;
        let chatReadState = {};
        let chatTypingState = {};
        try { if (kv.chat_read_state) chatReadState = JSON.parse(kv.chat_read_state); } catch (_) {}
        try { if (kv.chat_typing_state) chatTypingState = JSON.parse(kv.chat_typing_state); } catch (_) {}
        return jsonResponse({
          latestPostId: Number(postMeta.maxId || 0),
          postCount: Number(postMeta.cnt || 0),
          latestCommentId: Number(commMeta.maxId || 0),
          commentCount: Number(commMeta.cnt || 0),
          latestChatId: Number(chatMeta.maxId || 0),
          chatCount: Number(chatMeta.cnt || 0),
          chatUpdatedAt: String(chatMeta.maxUpd || ""),
          chatReadState,
          chatTypingState,
          mood_hyoni: kv.mood_hyoni || "",
          mood_hini: kv.mood_hini || "",
        });
      } catch (e) {
        return jsonResponse({
          latestPostId: 0, postCount: 0, latestCommentId: 0, commentCount: 0,
          latestChatId: 0, chatCount: 0, chatUpdatedAt: "", chatReadState: {},
        });
      }
    }

    // 4. [실시간 커플 대화(채팅) API] /api/chat
    if (url.pathname === "/api/chat" && request.method === "GET") {
      try {
        const afterId = parseInt(url.searchParams.get("afterId") || "0", 10);
        const beforeId = parseInt(url.searchParams.get("beforeId") || "0", 10);
        let results = [];
        if (afterId > 0) {
          const r = await env.DB.prepare("SELECT * FROM couple_chat WHERE id > ? ORDER BY id ASC LIMIT 100").bind(afterId).all();
          results = r.results || [];
        } else if (beforeId > 0) {
          const r = await env.DB.prepare("SELECT * FROM couple_chat WHERE id < ? ORDER BY id DESC LIMIT 40").bind(beforeId).all();
          results = (r.results || []).reverse();
        } else {
          const r = await env.DB.prepare("SELECT * FROM couple_chat ORDER BY id DESC LIMIT 80").all();
          results = (r.results || []).reverse();
        }
        return jsonResponse(results);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        let sender = "우리";
        let message = "";
        let imageUrl = "";
        let replyToId = 0;
        let replyPreview = "";
        const ct = request.headers.get("Content-Type") || "";

        if (ct.includes("multipart/form-data")) {
          const fd = await request.formData();
          sender = String(fd.get("sender") || "우리").trim();
          message = String(fd.get("message") || "").trim();
          replyToId = parseInt(String(fd.get("reply_to_id") || "0"), 10) || 0;
          replyPreview = String(fd.get("reply_preview") || "").trim().slice(0, 120);
          const file = fd.get("image");
          if (file && typeof file === "object" && file.size > 0) {
            const check = validateImageFile(file);
            if (!check.ok) return jsonResponse({ error: check.error }, 400);
            const fileName = `chat-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
            await env.BUCKET.put(fileName, file.stream(), {
              httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
            });
            imageUrl = `/api/images/${fileName}`;
          }
        } else {
          const body = await request.json().catch(() => ({}));
          sender = String(body.sender || "우리").trim();
          message = String(body.message || "").trim();
          replyToId = parseInt(String(body.reply_to_id || "0"), 10) || 0;
          replyPreview = String(body.reply_preview || "").trim().slice(0, 120);
        }

        if (!message && !imageUrl) return jsonResponse({ error: "메시지나 사진을 입력해주세요." }, 400);
        const nowIso = new Date().toISOString();
        const res = await env.DB.prepare(
          "INSERT INTO couple_chat (sender, message, image_url, reply_to_id, reply_preview, reactions_json, is_edited, is_deleted, updated_at, created_at) VALUES (?, ?, ?, ?, ?, '{}', 0, 0, ?, ?)"
        )
          .bind(sender, message, imageUrl, replyToId, replyPreview, nowIso, nowIso)
          .run();

        const newId = res?.meta?.last_row_id || Date.now();

        // 보낸 사람의 읽음 위치를 최신 메시지로 자동 갱신
        try {
          const readState = await getSettingJson("chat_read_state", {});
          const safeState = (readState && typeof readState === "object" && !Array.isArray(readState)) ? readState : {};
          safeState[sender] = Math.max(Number(safeState[sender] || 0), Number(newId));
          await saveSettingJson("chat_read_state", safeState);
        } catch (_) {}

        await sendMobilePush(env, ctx, {
          title: `💬 ${sender}님의 새 메시지`,
          body: message || "사진을 보냈습니다 📸",
          clickUrl: `${url.origin}/?open=chat`,
          sender,
        });

        return jsonResponse({
          success: true,
          id: newId,
          sender,
          message,
          image_url: imageUrl,
          reply_to_id: replyToId,
          reply_preview: replyPreview,
          reactions_json: "{}",
          is_edited: 0,
          is_deleted: 0,
          updated_at: nowIso,
          created_at: nowIso,
        });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "PUT") {
      try {
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "").trim();
        const nowIso = new Date().toISOString();

        if (action === "typing") {
          const sender = String(body.sender || "").trim();
          const isTyping = body.isTyping !== false;
          if (!sender) return jsonResponse({ success: true });
          const typingState = await getSettingJson("chat_typing_state", {});
          const safeTyping = (typingState && typeof typingState === "object" && !Array.isArray(typingState)) ? typingState : {};
          if (isTyping) safeTyping[sender] = Date.now();
          else delete safeTyping[sender];
          await saveSettingJson("chat_typing_state", safeTyping);
          return jsonResponse({ success: true });
        }

        if (action === "read") {
          const reader = String(body.reader || "").trim();
          const lastReadId = parseInt(String(body.lastReadId || "0"), 10) || 0;
          if (!reader || lastReadId <= 0) return jsonResponse({ success: true });
          const readState = await getSettingJson("chat_read_state", {});
          const safeState = (readState && typeof readState === "object" && !Array.isArray(readState)) ? readState : {};
          if (lastReadId > Number(safeState[reader] || 0)) {
            safeState[reader] = lastReadId;
            await saveSettingJson("chat_read_state", safeState);
          }
          return jsonResponse({ success: true, chatReadState: safeState });
        }

        const id = parseInt(String(body.id || "0"), 10);
        if (!id) return jsonResponse({ error: "유효한 메시지 ID가 필요합니다." }, 400);

        if (action === "edit") {
          const newMessage = String(body.message || "").trim();
          if (!newMessage) return jsonResponse({ error: "수정할 내용을 입력해주세요." }, 400);
          await env.DB.prepare("UPDATE couple_chat SET message = ?, is_edited = 1, updated_at = ? WHERE id = ? AND COALESCE(is_deleted, 0) = 0")
            .bind(newMessage, nowIso, id)
            .run();
          return jsonResponse({ success: true, id, message: newMessage, is_edited: 1, updated_at: nowIso });
        }

        if (action === "react") {
          const emoji = String(body.emoji || "").trim().slice(0, 8);
          const sender = String(body.sender || "우리").trim();
          if (!emoji) return jsonResponse({ error: "이모지를 선택해주세요." }, 400);
          const row = await env.DB.prepare("SELECT reactions_json FROM couple_chat WHERE id = ?").bind(id).first();
          let reactions = {};
          try {
            if (row?.reactions_json) reactions = JSON.parse(row.reactions_json);
          } catch (_) { reactions = {}; }
          const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
          if (list.includes(sender)) {
            reactions[emoji] = list.filter((u) => u !== sender);
            if (reactions[emoji].length === 0) delete reactions[emoji];
          } else {
            reactions[emoji] = [...list, sender];
          }
          const rJson = JSON.stringify(reactions);
          await env.DB.prepare("UPDATE couple_chat SET reactions_json = ?, updated_at = ? WHERE id = ?")
            .bind(rJson, nowIso, id)
            .run();
          return jsonResponse({ success: true, id, reactions_json: rJson, updated_at: nowIso });
        }

        return jsonResponse({ error: "지원하지 않는 요청입니다." }, 400);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const nowIso = new Date().toISOString();
        const row = await env.DB.prepare("SELECT image_url FROM couple_chat WHERE id = ?").bind(id).first();
        if (row?.image_url) await deleteR2ByUrl(row.image_url);
        // 소프트 삭제: 대화 맥락이 끊기지 않도록 말풍선 자리에 '삭제된 메시지입니다' 유지
        await env.DB.prepare("UPDATE couple_chat SET message = '', image_url = '', is_deleted = 1, updated_at = ? WHERE id = ?")
          .bind(nowIso, id)
          .run();
        return jsonResponse({ success: true, id, is_deleted: 1, updated_at: nowIso });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 5. [브라우저 Web Push 구독 & 테스트 API]
    if (url.pathname === "/api/push/vapid-public-key" && request.method === "GET") {
      try {
        const vapid = await getOrCreateVapidKeys(env);
        const cntRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions").first().catch(() => ({ cnt: 0 }));
        return jsonResponse({ publicKey: vapid.publicKey, subscribedCount: Number(cntRow?.cnt || 0) });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const sub = body.subscription || body;
        const endpoint = String(sub?.endpoint || "").trim();
        const p256dh = String(sub?.keys?.p256dh || "").trim();
        const auth = String(sub?.keys?.auth || "").trim();
        const role = normalizePushRole(body.userName || body.role || "");
        if (!endpoint || !p256dh || !auth) {
          return jsonResponse({ error: "유효한 푸시 구독 정보가 아닙니다." }, 400);
        }
        const ua = String(request.headers.get("User-Agent") || "").slice(0, 180);
        const nowIso = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (user_role, endpoint, p256dh, auth, user_agent, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET user_role = excluded.user_role, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`
        )
          .bind(role, endpoint, p256dh, auth, ua, nowIso)
          .run();
        return jsonResponse({ success: true, role });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/unsubscribe" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const endpoint = String(body.endpoint || "").trim();
        if (endpoint) {
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/push/test" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const mode = body.mode === "ntfy" ? "ntfy" : "webpush";
      const results = await sendMobilePush(env, ctx, {
        title: "Our Secret Space 💖",
        body: mode === "ntfy" ? "백업 ntfy 푸시 테스트 성공!" : "브라우저 자체 푸시 알람 연결 성공! 🔔",
        clickUrl: url.origin,
        testAll: true,
        mode,
      });
      const list = Array.isArray(results) ? results : [];
      if (list.length === 0) {
        return jsonResponse({
          error: mode === "ntfy"
            ? "먼저 백업용 ntfy 토픽을 입력하고 저장해주세요."
            : "먼저 위 [이 기기 푸시 켜기] 버튼을 눌러 이 브라우저를 구독 등록해 주세요.",
        }, 400);
      }
      const failed = list.filter((r) => !r.ok);
      const succeeded = list.filter((r) => r.ok);
      if (succeeded.length === 0) {
        return jsonResponse({ error: `발송 실패: ${failed[0]?.error || "알 수 없는 오류"}`, results: list }, 400);
      }
      return jsonResponse({
        success: true,
        mode,
        sentCount: succeeded.length,
        sentTopics: succeeded.map((r) => r.topic).filter(Boolean),
        failed,
      });
    }

    // 6. [기존 대용량 R2 이미지 제자리 최적화 API] /api/admin/optimize-image
    if (url.pathname === "/api/admin/optimize-image" && request.method === "POST") {
      try {
        const fd = await request.formData();
        const targetUrl = String(fd.get("targetUrl") || "").trim();
        const file = fd.get("image");
        if (!targetUrl.startsWith("/api/images/")) {
          return jsonResponse({ error: "유효한 내부 이미지 경로가 아닙니다." }, 400);
        }
        const check = validateImageFile(file);
        if (!check.ok) return jsonResponse({ error: check.error }, 400);

        const fileName = decodeURIComponent(targetUrl.replace("/api/images/", "").split("?")[0]);
        if (!fileName || fileName.includes("..")) {
          return jsonResponse({ error: "잘못된 파일명입니다." }, 400);
        }

        await env.BUCKET.put(fileName, file.stream(), {
          httpMetadata: {
            contentType: check.mime,
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
        // 엣지 캐시 무효화하여 다음 조회 시 압축된 파일이 즉시 서빙되도록 함
        const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(fileName)}`, { method: "GET" });
        await caches.default.delete(cacheKey);

        return jsonResponse({ success: true, fileName, newSize: file.size });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 7. [설정 API] (내부 대용량 백업 키 제외하여 경량화)
    if (url.pathname === "/api/settings" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT key, value FROM site_settings").all();
        const settings = {};
        (results || []).forEach((r) => {
          if (!INTERNAL_SETTING_KEYS.has(r.key)) settings[r.key] = r.value;
        });
        return jsonResponse(settings);
      } catch (e) {
        return jsonResponse({});
      }
    }

    if (url.pathname === "/api/settings" && request.method === "POST") {
      try {
        const { key, value } = await request.json();
        if (!key) return jsonResponse({ error: "설정 키가 필요합니다." }, 400);

        if (key === "banner_images") {
          try {
            const prevRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'banner_images'").first();
            const prevList = prevRow?.value ? JSON.parse(prevRow.value) : [];
            const nextList = typeof value === "string" ? JSON.parse(value) : [];
            if (Array.isArray(prevList) && Array.isArray(nextList)) {
              const nextSet = new Set(nextList);
              for (const oldUrl of prevList) {
                if (!nextSet.has(oldUrl)) await deleteR2ByUrl(oldUrl);
              }
            }
          } catch (e) {}
        }

        await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
          .bind(key, value, value)
          .run();
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 8. [파일 업로드 API] 배경, 프로필 교체
    if (url.pathname === "/api/admin/site-image" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const key = String(formData.get("key") || "").trim();
        const file = formData.get("image");
        if (!key) return jsonResponse({ error: "이미지 키가 필요합니다." }, 400);

        const check = validateImageFile(file);
        if (!check.ok) return jsonResponse({ error: check.error }, 400);

        if (key !== "banner_add") {
          try {
            const oldRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first();
            if (oldRow?.value) await deleteR2ByUrl(oldRow.value);
          } catch (e) {}
        }

        const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "");
        const fileName = `site-${safeKey}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${check.ext}`;
        await env.BUCKET.put(fileName, file.stream(), {
          httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
        });

        const fileUrl = `/api/images/${fileName}`;
        if (key !== "banner_add") {
          await env.DB.prepare("INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?")
            .bind(key, fileUrl, fileUrl)
            .run();
        }
        return jsonResponse({ success: true, imageUrl: fileUrl });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 9. [게시글 & 캘린더 다이어리 API]
    if (url.pathname === "/api/posts" && request.method === "GET") {
      try {
        const limit = parseInt(url.searchParams.get("limit") || "0", 10);
        const offset = parseInt(url.searchParams.get("offset") || "0", 10);
        if (limit > 0) {
          const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY id DESC LIMIT ? OFFSET ?")
            .bind(Math.min(limit, 200), Math.max(offset, 0))
            .all();
          return jsonResponse(results || []);
        }
        const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY id DESC").all();
        return jsonResponse(results || []);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const author = formData.get("author") || "익명";
        const username = formData.get("username") || "ourlove";
        const title = formData.get("title") || "무제";
        const category = formData.get("category") || "일상";
        const dateStr = formData.get("date") || "";
        const exactTime = formData.get("exactTime") || "";
        const createdAt = formData.get("createdAt") || new Date().toISOString();
        const content = formData.get("content") || "";

        const rawFiles = [...formData.getAll("images"), ...formData.getAll("image")];
        const validFiles = rawFiles.filter((f) => f && typeof f === "object" && f.size > 0);

        const fileUrls = [];
        for (const file of validFiles) {
          const check = validateImageFile(file);
          if (!check.ok) return jsonResponse({ error: check.error }, 400);
          const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
          await env.BUCKET.put(fileName, file.stream(), {
            httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
          });
          fileUrls.push(`/api/images/${fileName}`);
        }

        const finalImageUrl = fileUrls.length === 1 ? fileUrls[0] : fileUrls.length > 1 ? JSON.stringify(fileUrls) : "";
        const authorMeta = `${author}|${username}|${title}|${category}|${dateStr}|${exactTime}|${createdAt}`;
        const postInsertRes = await env.DB.prepare("INSERT INTO posts (author, content, image_url) VALUES (?, ?, ?)")
          .bind(authorMeta, content, finalImageUrl)
          .run();
        const newPostId = postInsertRes?.meta?.last_row_id || 0;

        await sendMobilePush(env, ctx, {
          title: `💌 ${author}님의 새 ${category}`,
          body: String(title),
          clickUrl: newPostId ? `${url.origin}/?open=post&id=${newPostId}` : url.origin,
          sender: String(author),
        });

        return jsonResponse({ success: true, id: newPostId, imageUrl: finalImageUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "PUT") {
      try {
        const formData = await request.formData();
        const id = formData.get("id");
        const title = formData.get("title") || "무제";
        const category = formData.get("category") || "일상";
        const content = formData.get("content") || "";
        const dateStr = formData.get("date") || "";
        const exactTime = formData.get("exactTime") || "";
        const createdAt = formData.get("createdAt") || new Date().toISOString();
        const authorMeta = formData.get("authorMeta");
        const keepImage = formData.get("keepImage") || "";

        const rawFiles = [...formData.getAll("images"), ...formData.getAll("image")];
        const validFiles = rawFiles.filter((f) => f && typeof f === "object" && f.size > 0);

        let finalImageUrl = keepImage;
        if (validFiles.length > 0) {
          const newUrls = [];
          for (const file of validFiles) {
            const check = validateImageFile(file);
            if (!check.ok) return jsonResponse({ error: check.error }, 400);
            const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${check.ext}`;
            await env.BUCKET.put(fileName, file.stream(), {
              httpMetadata: { contentType: check.mime, cacheControl: "public, max-age=31536000, immutable" },
            });
            newUrls.push(`/api/images/${fileName}`);
          }
          if (keepImage) {
            const trimmed = String(keepImage).trim();
            if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
              try {
                for (const u of JSON.parse(trimmed)) await deleteR2ByUrl(u);
              } catch (e) {}
            } else {
              await deleteR2ByUrl(trimmed);
            }
          }
          finalImageUrl = newUrls.length === 1 ? newUrls[0] : JSON.stringify(newUrls);
        }

        const newAuthorMeta = `${authorMeta}|${title}|${category}|${dateStr}|${exactTime}|${createdAt}`;
        await env.DB.prepare("UPDATE posts SET author = ?, content = ?, image_url = ? WHERE id = ?")
          .bind(newAuthorMeta, content, finalImageUrl, id)
          .run();

        return jsonResponse({ success: true, imageUrl: finalImageUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/posts" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const post = await env.DB.prepare("SELECT image_url FROM posts WHERE id = ?").bind(id).first();
        if (post && post.image_url) {
          const rawUrl = post.image_url.trim();
          if (rawUrl.startsWith("[") && rawUrl.endsWith("]")) {
            try {
              for (const u of JSON.parse(rawUrl)) await deleteR2ByUrl(String(u));
            } catch (e) {}
          } else {
            await deleteR2ByUrl(rawUrl);
          }
        }
        await env.DB.batch([
          env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id),
          env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(id),
        ]);
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 10. [댓글 API]
    if (url.pathname === "/api/comments" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM comments ORDER BY id ASC").all();
        return jsonResponse(results || []);
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/comments" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const pId = parseInt(reqData.postId || reqData.post_id || 0, 10);
        const author = String(reqData.author || "우리").trim();
        const username = String(reqData.username || (author === "효니" ? "hyoni" : author === "히니" ? "hini" : "ourlove")).trim();
        const content = String(reqData.content || "").trim();
        const commentTime = reqData.exactTime || reqData.created_at || new Date().toISOString();

        if (!pId) return jsonResponse({ error: "게시글 번호(postId)가 유효하지 않습니다." }, 400);
        if (!content) return jsonResponse({ error: "댓글 내용을 입력해 주세요." }, 400);

        let insertRes = null;
        try {
          insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, username, content, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(pId, author, username, content, commentTime)
            .run();
        } catch (colErr1) {
          try {
            insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, username, content) VALUES (?, ?, ?, ?)")
              .bind(pId, author, username, `${content}__time:${commentTime}__`)
              .run();
          } catch (colErr2) {
            try {
              insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, content, created_at) VALUES (?, ?, ?, ?)")
                .bind(pId, author, content, commentTime)
                .run();
            } catch (colErr3) {
              insertRes = await env.DB.prepare("INSERT INTO comments (post_id, author, content) VALUES (?, ?, ?)")
                .bind(pId, author, `${content}__time:${commentTime}__`)
                .run();
            }
          }
        }

        const newId = insertRes?.meta?.last_row_id || Date.now();
        await sendMobilePush(env, ctx, {
          title: `💬 ${author}님의 새 댓글`,
          body: content,
          clickUrl: `${url.origin}/?open=post&id=${pId}`,
          sender: author,
        });

        return jsonResponse({
          success: true,
          comment: {
            id: newId,
            post_id: pId,
            author,
            username,
            content,
            created_at: commentTime,
          },
        }, 200);
      } catch (e) {
        return jsonResponse({ error: `댓글 저장 오류: ${e.message}` }, 500);
      }
    }

    if (url.pathname === "/api/comments" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 11. [커플 Q&A API]
    if (url.pathname === "/api/questions" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_questions ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_questions_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_questions_json", []));
      }
    }

    if (url.pathname === "/api/questions" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const action = reqData.action || "create";

        if (action === "answer") {
          const qId = parseInt(reqData.id, 10);
          const author = String(reqData.author || "").trim();
          const answer = String(reqData.answer || "").trim();
          const answerTime = new Date().toISOString();

          try {
            if (author === "효니" || author.includes("효")) {
              await env.DB.prepare("UPDATE couple_questions SET answer_hyoni = ?, answered_at_hyoni = ? WHERE id = ?")
                .bind(answer, answerTime, qId)
                .run();
            } else {
              await env.DB.prepare("UPDATE couple_questions SET answer_hini = ?, answered_at_hini = ? WHERE id = ?")
                .bind(answer, answerTime, qId)
                .run();
            }
          } catch (dbErr) {}

          const list = await getSettingJson("couple_questions_json", []);
          const target = list.find((item) => Number(item.id) === qId);
          if (target) {
            if (author === "효니" || author.includes("효")) {
              target.answer_hyoni = answer;
              target.answered_at_hyoni = answerTime;
            } else {
              target.answer_hini = answer;
              target.answered_at_hini = answerTime;
            }
            await saveSettingJson("couple_questions_json", list);
          }
          return jsonResponse({ success: true, action: "answered" });
        }

        const question = String(reqData.question || "").trim();
        const category = String(reqData.category || "일상").trim();
        const createdBy = String(reqData.createdBy || reqData.created_by || reqData.author || "우리").trim();
        const nowIso = new Date().toISOString();
        if (!question) return jsonResponse({ error: "질문 내용을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare("INSERT INTO couple_questions (question, category, created_by, created_at) VALUES (?, ?, ?, ?)")
            .bind(question, category, createdBy, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_questions_json", []);
        list.unshift({
          id: newId, question, category, created_by: createdBy,
          answer_hyoni: "", answer_hini: "", answered_at_hyoni: "", answered_at_hini: "", created_at: nowIso,
        });
        await saveSettingJson("couple_questions_json", list);
        return jsonResponse({ success: true, id: newId, question }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/questions" && request.method === "PUT") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const qId = parseInt(reqData.id, 10);
        const question = String(reqData.question || "").trim();
        const category = String(reqData.category || "일상").trim();
        if (!qId || !question) return jsonResponse({ error: "유효한 질문 정보를 입력하세요." }, 400);

        try {
          await env.DB.prepare("UPDATE couple_questions SET question = ?, category = ? WHERE id = ?").bind(question, category, qId).run();
        } catch (dbErr) {}
        const list = await getSettingJson("couple_questions_json", []);
        const target = list.find((item) => Number(item.id) === qId);
        if (target) {
          target.question = question;
          target.category = category;
          await saveSettingJson("couple_questions_json", list);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/questions" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const qId = parseInt(id, 10);
        try {
          await env.DB.prepare("DELETE FROM couple_questions WHERE id = ?").bind(qId).run();
        } catch (dbErr) {}
        const list = await getSettingJson("couple_questions_json", []);
        await saveSettingJson("couple_questions_json", list.filter((item) => Number(item.id) !== qId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 12. [데이트 장소 API]
    if (url.pathname === "/api/places" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_places ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_places_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_places_json", []));
      }
    }

    if (url.pathname === "/api/places" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const name = String(reqData.name || "").trim();
        const category = String(reqData.category || "맛집").trim();
        const address = String(reqData.address || "").trim();
        let naverMapUrl = String(reqData.naver_map_url || reqData.naverMapUrl || "").trim();
        if (!naverMapUrl && name) naverMapUrl = `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
        const notes = String(reqData.notes || "").trim();
        const author = String(reqData.author || "우리").trim();
        const visited = reqData.visited ? 1 : 0;
        const rating = parseInt(reqData.rating || 5, 10);
        const nowIso = new Date().toISOString();
        if (!name) return jsonResponse({ error: "장소 또는 하고 싶은 일의 이름을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO couple_places (name, category, address, naver_map_url, notes, author, visited, rating, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
            .bind(name, category, address, naverMapUrl, notes, author, visited, rating, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_places_json", []);
        list.unshift({ id: newId, name, category, address, naver_map_url: naverMapUrl, notes, author, visited, rating, created_at: nowIso });
        await saveSettingJson("couple_places_json", list);
        return jsonResponse({ success: true, id: newId, naver_map_url: naverMapUrl }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/places" && request.method === "PUT") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const pId = parseInt(reqData.id, 10);
        if (!pId) return jsonResponse({ error: "유효한 장소 ID가 필요합니다." }, 400);

        if (reqData.toggleVisited !== undefined) {
          const visitedVal = reqData.visited ? 1 : 0;
          try {
            await env.DB.prepare("UPDATE couple_places SET visited = ? WHERE id = ?").bind(visitedVal, pId).run();
          } catch (e) {}
          const list = await getSettingJson("couple_places_json", []);
          const target = list.find((item) => Number(item.id) === pId);
          if (target) {
            target.visited = visitedVal;
            await saveSettingJson("couple_places_json", list);
          }
          return jsonResponse({ success: true, visited: visitedVal });
        }

        const name = String(reqData.name || "").trim();
        const category = String(reqData.category || "맛집").trim();
        const address = String(reqData.address || "").trim();
        let naverMapUrl = String(reqData.naver_map_url || reqData.naverMapUrl || "").trim();
        if (!naverMapUrl && name) naverMapUrl = `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
        const notes = String(reqData.notes || "").trim();
        const visited = reqData.visited ? 1 : 0;
        const rating = parseInt(reqData.rating || 5, 10);

        try {
          await env.DB.prepare(
            "UPDATE couple_places SET name = ?, category = ?, address = ?, naver_map_url = ?, notes = ?, visited = ?, rating = ? WHERE id = ?"
          )
            .bind(name, category, address, naverMapUrl, notes, visited, rating, pId)
            .run();
        } catch (e) {}
        const list = await getSettingJson("couple_places_json", []);
        const target = list.find((item) => Number(item.id) === pId);
        if (target) {
          Object.assign(target, { name, category, address, naver_map_url: naverMapUrl, notes, visited, rating });
          await saveSettingJson("couple_places_json", list);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/places" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const pId = parseInt(id, 10);
        try {
          await env.DB.prepare("DELETE FROM couple_places WHERE id = ?").bind(pId).run();
        } catch (e) {}
        const list = await getSettingJson("couple_places_json", []);
        await saveSettingJson("couple_places_json", list.filter((item) => Number(item.id) !== pId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 13. [하루 일정 & 챙길 물품 API]
    if (url.pathname === "/api/planner" && request.method === "GET") {
      try {
        const reqDate = url.searchParams.get("date");
        if (reqDate) {
          const row = await env.DB.prepare("SELECT * FROM daily_planner WHERE plan_date = ?").bind(reqDate).first();
          if (row) return jsonResponse(row);
          const allPlans = await getSettingJson("daily_planner_json", {});
          return jsonResponse(allPlans[reqDate] || { plan_date: reqDate, timetable_json: "[]", packing_items_json: "[]", notes: "" });
        } else {
          const { results } = await env.DB.prepare("SELECT * FROM daily_planner ORDER BY plan_date DESC").all();
          if (results && results.length > 0) return jsonResponse(results);
          return jsonResponse(Object.values(await getSettingJson("daily_planner_json", {})));
        }
      } catch (e) {
        const reqDate = url.searchParams.get("date");
        const allPlans = await getSettingJson("daily_planner_json", {});
        if (reqDate) return jsonResponse(allPlans[reqDate] || { plan_date: reqDate, timetable_json: "[]", packing_items_json: "[]", notes: "" });
        return jsonResponse(Object.values(allPlans));
      }
    }

    if (url.pathname === "/api/planner" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const planDate = String(reqData.plan_date || reqData.planDate || new Date().toISOString().split("T")[0]).trim();
        const title = String(reqData.title || `${planDate} 데이트 계획`).trim();
        const timetableJson = typeof reqData.timetable_json === "string" ? reqData.timetable_json : JSON.stringify(reqData.timetable || []);
        const packingJson = typeof reqData.packing_items_json === "string" ? reqData.packing_items_json : JSON.stringify(reqData.packing_items || []);
        const notes = String(reqData.notes || "").trim();
        const nowIso = new Date().toISOString();

        try {
          await env.DB.prepare(`
            INSERT INTO daily_planner (plan_date, title, timetable_json, packing_items_json, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(plan_date) DO UPDATE SET
              title = excluded.title,
              timetable_json = excluded.timetable_json,
              packing_items_json = excluded.packing_items_json,
              notes = excluded.notes,
              updated_at = excluded.updated_at
          `)
            .bind(planDate, title, timetableJson, packingJson, notes, nowIso, nowIso)
            .run();
        } catch (dbErr) {}

        const allPlans = await getSettingJson("daily_planner_json", {});
        allPlans[planDate] = { plan_date: planDate, title, timetable_json: timetableJson, packing_items_json: packingJson, notes, updated_at: nowIso };
        await saveSettingJson("daily_planner_json", allPlans);
        return jsonResponse({ success: true, plan_date: planDate }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/planner" && request.method === "DELETE") {
      try {
        const { date } = await request.json();
        if (date) {
          try { await env.DB.prepare("DELETE FROM daily_planner WHERE plan_date = ?").bind(date).run(); } catch (e) {}
          const allPlans = await getSettingJson("daily_planner_json", {});
          delete allPlans[date];
          await saveSettingJson("daily_planner_json", allPlans);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14. [사랑의 커플 쿠폰북 API]
    if (url.pathname === "/api/coupons" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM couple_coupons ORDER BY id DESC").all();
        if (results && results.length > 0) return jsonResponse(results);
        return jsonResponse(await getSettingJson("couple_coupons_json", []));
      } catch (e) {
        return jsonResponse(await getSettingJson("couple_coupons_json", []));
      }
    }

    if (url.pathname === "/api/coupons" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const action = reqData.action || "create";

        if (action === "use") {
          const cId = parseInt(reqData.id, 10);
          const usedAt = new Date().toISOString();
          try {
            await env.DB.prepare("UPDATE couple_coupons SET status = 'used', used_at = ? WHERE id = ?").bind(usedAt, cId).run();
          } catch (e) {}
          const list = await getSettingJson("couple_coupons_json", []);
          const target = list.find((item) => Number(item.id) === cId);
          if (target) {
            target.status = "used";
            target.used_at = usedAt;
            await saveSettingJson("couple_coupons_json", list);
          }
          return jsonResponse({ success: true, status: "used", used_at: usedAt });
        }

        const title = String(reqData.title || "").trim();
        const description = String(reqData.description || "").trim();
        const issuer = String(reqData.issuer || "효니").trim();
        const receiver = String(reqData.receiver || (issuer === "효니" ? "히니" : "효니")).trim();
        const nowIso = new Date().toISOString();
        if (!title) return jsonResponse({ error: "쿠폰 이름을 입력해주세요." }, 400);

        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO couple_coupons (title, description, issuer, receiver, status, created_at) VALUES (?, ?, ?, ?, 'available', ?)"
          )
            .bind(title, description, issuer, receiver, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (e) {}

        const list = await getSettingJson("couple_coupons_json", []);
        list.unshift({ id: newId, title, description, issuer, receiver, status: "available", used_at: "", created_at: nowIso });
        await saveSettingJson("couple_coupons_json", list);
        return jsonResponse({ success: true, id: newId }, 200);
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/coupons" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const cId = parseInt(id, 10);
        try { await env.DB.prepare("DELETE FROM couple_coupons WHERE id = ?").bind(cId).run(); } catch (e) {}
        const list = await getSettingJson("couple_coupons_json", []);
        await saveSettingJson("couple_coupons_json", list.filter((item) => Number(item.id) !== cId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14.5 [타임캡슐 편지 API] /api/capsules (개봉일 전까지 서버에서 내용 잠금)
    if (url.pathname === "/api/capsules" && request.method === "GET") {
      try {
        const todayKst = getKstDateString();
        let rows = [];
        try {
          const r = await env.DB.prepare("SELECT * FROM time_capsules ORDER BY unlock_date ASC, id DESC").all();
          rows = r.results || [];
        } catch (_) {}
        if (!rows.length) rows = await getSettingJson("time_capsules_json", []);
        return jsonResponse(rows.map((c) => sanitizeCapsuleForClient(c, todayKst)));
      } catch (e) {
        return jsonResponse([]);
      }
    }

    if (url.pathname === "/api/capsules" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "create").trim();
        const todayKst = getKstDateString();

        if (action === "open") {
          const cId = parseInt(body.id, 10);
          let target = null;
          try {
            target = await env.DB.prepare("SELECT * FROM time_capsules WHERE id = ?").bind(cId).first();
          } catch (_) {}
          const list = await getSettingJson("time_capsules_json", []);
          if (!target) target = list.find((x) => Number(x.id) === cId);
          if (!target) return jsonResponse({ error: "타임캡슐을 찾을 수 없습니다." }, 404);
          if (String(target.unlock_date || "") > todayKst) {
            return jsonResponse({ error: `${target.unlock_date} 자정부터 개봉할 수 있어요 🔒` }, 403);
          }
          try {
            await env.DB.prepare("UPDATE time_capsules SET is_opened = 1 WHERE id = ?").bind(cId).run();
          } catch (_) {}
          const item = list.find((x) => Number(x.id) === cId);
          if (item) {
            item.is_opened = 1;
            await saveSettingJson("time_capsules_json", list);
          }
          return jsonResponse({ success: true, capsule: { ...target, is_opened: 1, locked: false } });
        }

        const title = String(body.title || "").trim();
        const content = String(body.content || "").trim();
        const sender = String(body.sender || "우리").trim();
        const receiver = String(body.receiver || (sender.includes("효") ? "히니" : "효니")).trim();
        const unlockDate = String(body.unlock_date || "").trim();
        if (!title || !content || !/^\d{4}-\d{2}-\d{2}$/.test(unlockDate)) {
          return jsonResponse({ error: "제목, 편지 내용, 개봉 날짜를 모두 입력해주세요." }, 400);
        }
        const nowIso = new Date().toISOString();
        let newId = Date.now();
        try {
          const res = await env.DB.prepare(
            "INSERT INTO time_capsules (title, content, sender, receiver, unlock_date, is_opened, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
          )
            .bind(title, content, sender, receiver, unlockDate, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (_) {}
        const record = { id: newId, title, content, sender, receiver, unlock_date: unlockDate, is_opened: 0, created_at: nowIso };
        const list = await getSettingJson("time_capsules_json", []);
        list.unshift(record);
        await saveSettingJson("time_capsules_json", list);

        await sendMobilePush(env, ctx, {
          title: `⏳ ${sender}님이 타임캡슐 편지를 봉인했어요`,
          body: `"${title}" · ${unlockDate}에 열립니다 💌`,
          clickUrl: `${url.origin}/?open=capsules`,
          sender,
        });
        return jsonResponse({ success: true, capsule: sanitizeCapsuleForClient(record, todayKst) });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    if (url.pathname === "/api/capsules" && request.method === "DELETE") {
      try {
        const { id } = await request.json();
        const cId = parseInt(id, 10);
        try { await env.DB.prepare("DELETE FROM time_capsules WHERE id = ?").bind(cId).run(); } catch (_) {}
        const list = await getSettingJson("time_capsules_json", []);
        await saveSettingJson("time_capsules_json", list.filter((x) => Number(x.id) !== cId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 14.6 [기념일 자동 알림 미리보기 / 수동 실행 API]
    if (url.pathname === "/api/push/cron-preview" && request.method === "POST") {
      try {
        const summary = await runDailyAnniversaryCheck(env, ctx, url.origin, true);
        return jsonResponse({ success: true, ...summary });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 15. [R2 미디어 서빙 - Cloudflare Edge Cache + ETag/304]
    if (url.pathname.startsWith("/api/images/") && request.method === "GET") {
      const fileName = decodeURIComponent(url.pathname.replace("/api/images/", ""));
      if (!fileName || fileName.includes("..")) return new Response("Invalid file", { status: 400 });

      const cache = caches.default;
      const cacheKey = new Request(`${url.origin}/__r2_cache/${encodeURIComponent(fileName)}`, { method: "GET" });
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const ifNoneMatch = request.headers.get("If-None-Match");
        if (ifNoneMatch && cachedRes.headers.get("etag") === ifNoneMatch) {
          return new Response(null, { status: 304, headers: cachedRes.headers });
        }
        return cachedRes;
      }

      const object = await env.BUCKET.get(fileName);
      if (!object) return new Response("Not found", { status: 404 });

      const ifNoneMatch = request.headers.get("If-None-Match");
      if (ifNoneMatch && object.httpEtag === ifNoneMatch) {
        return new Response(null, {
          status: 304,
          headers: { etag: object.httpEtag, "Cache-Control": "public, max-age=31536000, immutable" },
        });
      }

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      if (!headers.get("Content-Type")) headers.set("Content-Type", "application/octet-stream");
      headers.set("etag", object.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      headers.set("X-Content-Type-Options", "nosniff");

      const response = new Response(object.body, { headers });
      if (ctx && typeof ctx.waitUntil === "function") {
        const cacheHeaders = new Headers(headers);
        cacheHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
        ctx.waitUntil(cache.put(cacheKey, new Response(response.clone().body, { headers: cacheHeaders })));
      }
      return response;
    }

    return jsonResponse({ error: "Not found" }, 404);
  },

  async scheduled(event, env, ctx) {
    const origin = String(env.ALLOWED_ORIGIN || "https://uncommonweneed.shop").replace(/\/+$/, "");
    ctx.waitUntil(runDailyAnniversaryCheck(env, ctx, origin, false));
  },
};