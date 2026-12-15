/**
 * Our Secret Space - Service Worker v4.14 (PWA Installability, Deep-Link Push & Notifications)
 * public/sw.js 위치에 배포하세요.
 */

const SW_CACHE_NAME = "our-story-static-v4.14";
const IMAGE_CACHE_NAME = "our-story-images-v1";
const MAX_CACHED_IMAGES = 200;
const STATIC_ASSETS = ["/manifest.json", "/icon-192.png?v=4.14", "/icon-512.png?v=4.14", "/apple-touch-icon.png?v=4.14", "/app.css?v=4.14", "/app.js?v=4.14", "/shortcut-chat.png?v=4.14", "/shortcut-calendar.png?v=4.14", "/shortcut-capsule.png?v=4.14"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SW_CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SW_CACHE_NAME && k !== IMAGE_CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Chrome / 삼성 인터넷 정식 PWA 앱 설치 요건을 충족하는 경량 네트워크 우선 fetch 핸들러
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 사진(/api/images/*)은 기기 로컬 캐시 우선(Cache-First)으로 0ms 즉시 로딩
  if (url.pathname.startsWith("/api/images/")) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone()).then(async () => {
            try {
              const keys = await cache.keys();
              if (keys.length > MAX_CACHED_IMAGES) {
                const excess = keys.slice(0, keys.length - MAX_CACHED_IMAGES);
                await Promise.all(excess.map((k) => cache.delete(k)));
              }
            } catch (_) {}
          }).catch(() => {});
        }
        return res;
      })
    );
    return;
  }

  if (url.pathname.startsWith("/api/")) return;

  if (STATIC_ASSETS.includes(url.pathname) || STATIC_ASSETS.includes(url.pathname + url.search)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(SW_CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // HTML 등 일반 문서는 항상 최신 버전 우선 (오프라인일 때만 캐시 폴백)
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});

// 페이지에서 보낸 로컬 알림 요청을 휴대폰 OS 알림으로 표시
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SHOW_NOTIFICATION") {
    const title = data.title || "Our Secret Space 💖";
    const options = {
      body: data.body || "새로운 소식이 도착했어요!",
      icon: "/icon-192.png?v=4.14",
      badge: "/icon-192.png?v=4.14",
      tag: data.tag || "our-story-alert",
      renotify: true,
      vibrate: [150, 80, 150],
      data: { url: data.url || "/" },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  }
});

// 서버 Push 이벤트 수신 시 표시
self.addEventListener("push", (event) => {
  let payload = { title: "Our Secret Space 💖", body: "새로운 소식이 도착했어요!", url: "/" };
  if (event.data) {
    try {
      payload = Object.assign(payload, event.data.json());
    } catch (e) {
      payload.body = event.data.text();
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png?v=4.14",
      badge: "/icon-192.png?v=4.14",
      tag: payload.tag || ("our-story-push-" + Date.now()),
      renotify: true,
      vibrate: [150, 80, 150],
      data: { url: payload.url || "/" },
    })
  );
});

// 알림 클릭 시 열려있는 탭으로 딥링크 이동 또는 새 창 열기
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ("focus" in client) {
          client.postMessage({ type: "DEEP_LINK", url: targetUrl });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
