/**
 * Our Secret Space - Cloudflare Workers Backend API (Hardened & Optimized)
 * Domain: https://uncommonweneed.shop
 *
 * 보안 설정 (필수):
 *   npx wrangler secret put admin_key
 *   (선택) npx wrangler secret put SESSION_SECRET
 *
 * 기능 모듈:
 * 1. [인증 & 세션 API] /api/login, /api/logout, /api/me (Cloudflare Secret admin_key + HMAC-SHA256 HttpOnly 쿠키)
 * 2. [경량 동기화 API] /api/sync (폴링 최적화)
 * 3. [설정 API] /api/settings (GET, POST)
 * 4. [관리자 이미지 API] /api/admin/site-image (POST - MIME/용량 검증 + 기존 R2 고아 파일 정리)
 * 5. [게시글 & 캘린더 다이어리 API] /api/posts (GET, POST, PUT, DELETE)
 * 6. [댓글 API] /api/comments (GET, POST, DELETE)
 * 7. [커플 Q&A API] /api/questions (GET, POST, PUT, DELETE)
 * 8. [데이트 장소 API] /api/places (GET, POST, PUT, DELETE)
 * 9. [하루 일정 & 챙길 물품 API] /api/planner (GET, POST, DELETE)
 * 10. [커플 쿠폰북 API] /api/coupons (GET, POST, DELETE)
 * 11. [R2 미디어 서빙] /api/images/* (GET - 인증 보호 + ETag/304 + Cloudflare Cache API)
 */

const SESSION_COOKIE_NAME = "our_space_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30일
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB 제한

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
  const data = new TextEncoder().encode(text);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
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
  const cookies = cookieHeader.split(";");
  for (const c of cookies) {
    const idx = c.indexOf("=");
    if (idx === -1) continue;
    const k = c.slice(0, idx).trim();
    if (k === name) return c.slice(idx + 1).trim();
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isHttps = url.protocol === "https:";
    const allowedOrigin = getAllowedOrigin(request, env, url);
    const secHeaders = getSecurityHeaders(allowedOrigin);

    // OPTIONS 사전 요청(CORS)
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

    // 정적 파일 서빙 (API 경로 외)
    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) {
        const assetRes = await env.ASSETS.fetch(request);
        const newHeaders = new Headers(assetRes.headers);
        newHeaders.set("X-Content-Type-Options", "nosniff");
        newHeaders.set("X-Frame-Options", "DENY");
        newHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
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

    // 1-A. [인증 API] 로그인 (POST /api/login)
    if (url.pathname === "/api/login" && request.method === "POST") {
      try {
        const reqData = await request.json().catch(() => ({}));
        const inputPw = String(reqData.password || reqData.pw || reqData.admin_key || "").trim();

        if (!inputPw) {
          return jsonResponse({ error: "비밀번호(admin_key)를 입력해주세요." }, 400);
        }

        const isValid = await timingSafeStringEqual(inputPw, adminKey);
        if (!isValid) {
          return jsonResponse({ error: "비밀번호가 올바르지 않습니다. 다시 입력해 주세요." }, 401);
        }

        const token = await createSessionToken(sessionSecret);
        return jsonResponse(
          {
            success: true,
            username: "ourlove",
            fullName: "우리",
            isAdmin: true,
            status: "approved",
          },
          200,
          { "Set-Cookie": buildSessionCookie(token, isHttps) }
        );
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 1-B. [인증 API] 로그아웃 (POST /api/logout)
    if (url.pathname === "/api/logout" && request.method === "POST") {
      return jsonResponse(
        { success: true },
        200,
        { "Set-Cookie": buildSessionCookie("", isHttps, 0) }
      );
    }

    // =========================================================================
    // [전역 API 인증 미들웨어]
    // 로그인/로그아웃을 제외한 모든 /api/* 요청은 HttpOnly 세션 쿠키 또는 X-Admin-Key 필수
    // =========================================================================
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

    // 1-C. [세션 확인 API] (GET /api/me)
    if (url.pathname === "/api/me" && request.method === "GET") {
      return jsonResponse({ authenticated: true });
    }

    // 헬퍼: site_settings 기반 JSON 스토리지 안전 읽기/저장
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
      if (!imageUrl || typeof imageUrl !== "string") return;
      if (!imageUrl.startsWith("/api/images/")) return;
      const key = imageUrl.replace("/api/images/", "").split("?")[0];
      if (!key) return;
      try {
        await env.BUCKET.delete(key);
      } catch (e) {}
    };

    // 2. [경량 동기화 API] 8초 전체 폴링 대체용
    if (url.pathname === "/api/sync" && request.method === "GET") {
      try {
        const [postMeta, commMeta] = await Promise.all([
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM posts").first().catch(() => ({ maxId: 0, cnt: 0 })),
          env.DB.prepare("SELECT MAX(id) AS maxId, COUNT(*) AS cnt FROM comments").first().catch(() => ({ maxId: 0, cnt: 0 })),
        ]);
        return jsonResponse({
          latestPostId: Number(postMeta?.maxId || 0),
          postCount: Number(postMeta?.cnt || 0),
          latestCommentId: Number(commMeta?.maxId || 0),
          commentCount: Number(commMeta?.cnt || 0),
        });
      } catch (e) {
        return jsonResponse({ latestPostId: 0, postCount: 0, latestCommentId: 0, commentCount: 0 });
      }
    }

    // 3. [설정 API]
    if (url.pathname === "/api/settings" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT key, value FROM site_settings").all();
        const settings = {};
        (results || []).forEach((r) => {
          settings[r.key] = r.value;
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

        // 배너 목록 갱신 시 삭제된 이미지 R2 정리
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

    // 4. [파일 업로드 API] 배경, 프로필 등 사진 교체 (MIME/크기 검증 + 이전 파일 정리)
    if (url.pathname === "/api/admin/site-image" && request.method === "POST") {
      try {
        const formData = await request.formData();
        const key = String(formData.get("key") || "").trim();
        const file = formData.get("image");
        if (!key) return jsonResponse({ error: "이미지 키가 필요합니다." }, 400);

        const check = validateImageFile(file);
        if (!check.ok) return jsonResponse({ error: check.error }, 400);

        // 기존 단일 키(profile_1, profile_2 등) 교체 시 이전 R2 파일 삭제
        if (key !== "banner_add") {
          try {
            const oldRow = await env.DB.prepare("SELECT value FROM site_settings WHERE key = ?").bind(key).first();
            if (oldRow?.value) await deleteR2ByUrl(oldRow.value);
          } catch (e) {}
        }

        const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "");
        const fileName = `site-${safeKey}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${check.ext}`;
        await env.BUCKET.put(fileName, file.stream(), {
          httpMetadata: {
            contentType: check.mime,
            cacheControl: "public, max-age=31536000, immutable",
          },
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

    // 5. [게시글 & 캘린더 다이어리 API]
    if (url.pathname === "/api/posts" && request.method === "GET") {
      try {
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
            httpMetadata: {
              contentType: check.mime,
              cacheControl: "public, max-age=31536000, immutable",
            },
          });
          fileUrls.push(`/api/images/${fileName}`);
        }

        const finalImageUrl = fileUrls.length === 1 ? fileUrls[0] : fileUrls.length > 1 ? JSON.stringify(fileUrls) : "";
        const authorMeta = `${author}|${username}|${title}|${category}|${dateStr}|${exactTime}|${createdAt}`;
        await env.DB.prepare("INSERT INTO posts (author, content, image_url) VALUES (?, ?, ?)")
          .bind(authorMeta, content, finalImageUrl)
          .run();

        return jsonResponse({ success: true, imageUrl: finalImageUrl }, 200);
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
              httpMetadata: {
                contentType: check.mime,
                cacheControl: "public, max-age=31536000, immutable",
              },
            });
            newUrls.push(`/api/images/${fileName}`);
          }
          // 기존 이미지가 교체되었으므로 이전 R2 이미지 정리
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
        await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM comments WHERE post_id = ?").bind(id).run();
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 6. [댓글 API]
    if (url.pathname === "/api/comments" && request.method === "GET") {
      try {
        const { results } = await env.DB.prepare("SELECT * FROM comments ORDER BY id ASC").all();
        return jsonResponse(results || []);
      } catch (e) {
        try {
          await env.DB.prepare(`
            CREATE TABLE IF NOT EXISTS comments (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              post_id INTEGER NOT NULL,
              author TEXT NOT NULL,
              username TEXT NOT NULL DEFAULT 'ourlove',
              content TEXT NOT NULL,
              created_at TEXT
            )
          `).run();
        } catch (initErr) {}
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

        try {
          await env.DB.prepare(`
            CREATE TABLE IF NOT EXISTS comments (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              post_id INTEGER NOT NULL,
              author TEXT NOT NULL,
              username TEXT NOT NULL DEFAULT 'ourlove',
              content TEXT NOT NULL,
              created_at TEXT
            )
          `).run();
        } catch (tblErr) {}

        try {
          await env.DB.prepare("INSERT INTO comments (post_id, author, username, content, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(pId, author, username, content, commentTime)
            .run();
        } catch (colErr1) {
          try {
            await env.DB.prepare("INSERT INTO comments (post_id, author, username, content) VALUES (?, ?, ?, ?)")
              .bind(pId, author, username, `${content}__time:${commentTime}__`)
              .run();
          } catch (colErr2) {
            try {
              await env.DB.prepare("INSERT INTO comments (post_id, author, content, created_at) VALUES (?, ?, ?, ?)")
                .bind(pId, author, content, commentTime)
                .run();
            } catch (colErr3) {
              await env.DB.prepare("INSERT INTO comments (post_id, author, content) VALUES (?, ?, ?)")
                .bind(pId, author, `${content}__time:${commentTime}__`)
                .run();
            }
          }
        }
        return jsonResponse({ success: true }, 200);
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

    // 7. [커플 Q&A API]
    if (url.pathname === "/api/questions" && request.method === "GET") {
      try {
        await env.DB.prepare(`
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
        `).run();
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
          await env.DB.prepare(`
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
          `).run();
          const res = await env.DB.prepare("INSERT INTO couple_questions (question, category, created_by, created_at) VALUES (?, ?, ?, ?)")
            .bind(question, category, createdBy, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_questions_json", []);
        list.unshift({
          id: newId,
          question,
          category,
          created_by: createdBy,
          answer_hyoni: "",
          answer_hini: "",
          answered_at_hyoni: "",
          answered_at_hini: "",
          created_at: nowIso,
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
          await env.DB.prepare("UPDATE couple_questions SET question = ?, category = ? WHERE id = ?")
            .bind(question, category, qId)
            .run();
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

    // 8. [데이트 장소 API]
    if (url.pathname === "/api/places" && request.method === "GET") {
      try {
        await env.DB.prepare(`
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
        `).run();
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
          await env.DB.prepare(`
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
          `).run();
          const res = await env.DB.prepare(
            "INSERT INTO couple_places (name, category, address, naver_map_url, notes, author, visited, rating, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
            .bind(name, category, address, naverMapUrl, notes, author, visited, rating, nowIso)
            .run();
          if (res?.meta?.last_row_id) newId = res.meta.last_row_id;
        } catch (dbErr) {}

        const list = await getSettingJson("couple_places_json", []);
        list.unshift({
          id: newId,
          name,
          category,
          address,
          naver_map_url: naverMapUrl,
          notes,
          author,
          visited,
          rating,
          created_at: nowIso,
        });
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

    // 9. [하루 일정 & 챙길 물품 API]
    if (url.pathname === "/api/planner" && request.method === "GET") {
      try {
        await env.DB.prepare(`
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
        `).run();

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
        const timetableJson =
          typeof reqData.timetable_json === "string"
            ? reqData.timetable_json
            : JSON.stringify(reqData.timetable || reqData.timetable_json || []);
        const packingJson =
          typeof reqData.packing_items_json === "string"
            ? reqData.packing_items_json
            : JSON.stringify(reqData.packing_items || reqData.packing_items_json || []);
        const notes = String(reqData.notes || "").trim();
        const nowIso = new Date().toISOString();

        try {
          await env.DB.prepare(`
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
          `).run();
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
          try {
            await env.DB.prepare("DELETE FROM daily_planner WHERE plan_date = ?").bind(date).run();
          } catch (e) {}
          const allPlans = await getSettingJson("daily_planner_json", {});
          delete allPlans[date];
          await saveSettingJson("daily_planner_json", allPlans);
        }
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 10. [사랑의 커플 쿠폰북 API]
    if (url.pathname === "/api/coupons" && request.method === "GET") {
      try {
        await env.DB.prepare(`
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
        `).run();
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
          await env.DB.prepare(`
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
          `).run();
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
        try {
          await env.DB.prepare("DELETE FROM couple_coupons WHERE id = ?").bind(cId).run();
        } catch (e) {}
        const list = await getSettingJson("couple_coupons_json", []);
        await saveSettingJson("couple_coupons_json", list.filter((item) => Number(item.id) !== cId));
        return jsonResponse({ success: true });
      } catch (e) {
        return jsonResponse({ error: e.message }, 500);
      }
    }

    // 11. [R2 미디어 서빙 - Cloudflare Edge Cache + ETag/304 최적화]
    if (url.pathname.startsWith("/api/images/") && request.method === "GET") {
      const fileName = decodeURIComponent(url.pathname.replace("/api/images/", ""));
      if (!fileName || fileName.includes("..")) {
        return new Response("Invalid file", { status: 400 });
      }

      // Cloudflare Cache API 조회 (이미 인증된 요청만 여기 도달)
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
          headers: {
            etag: object.httpEtag,
            "Cache-Control": "private, max-age=31536000, immutable",
          },
        });
      }

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      if (!headers.get("Content-Type")) headers.set("Content-Type", "application/octet-stream");
      headers.set("etag", object.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "private, max-age=31536000, immutable");
      headers.set("X-Content-Type-Options", "nosniff");

      const response = new Response(object.body, { headers });
      if (ctx && typeof ctx.waitUntil === "function") {
        // 엣지 캐시에는 public max-age로 저장하여 R2 왕복 최소화 (접근 자체는 위 미들웨어가 보호)
        const cacheHeaders = new Headers(headers);
        cacheHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
        ctx.waitUntil(cache.put(cacheKey, new Response(response.clone().body, { headers: cacheHeaders })));
      }
      return response;
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};