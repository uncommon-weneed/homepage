/**
 * Our Secret Space - Service Worker (PWA & Mobile Browser Notifications)
 * public/sw.js 위치에 배포하세요.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// 페이지에서 보낸 로컬 알림 요청을 휴대폰 OS 알림으로 표시
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SHOW_NOTIFICATION") {
    const title = data.title || "Our Secret Space 💖";
    const options = {
      body: data.body || "새로운 소식이 도착했어요!",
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
      tag: "our-story-push",
      renotify: true,
      vibrate: [150, 80, 150],
      data: { url: payload.url || "/" },
    })
  );
});

// 알림 클릭 시 열려있는 탭 포커스 또는 새 창 열기
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});