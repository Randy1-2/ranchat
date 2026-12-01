// ============================================================================
//  sw.js — service worker: makes the app installable and load fast / offline.
//
//  If you change any app file and phones still show the old version,
//  bump VERSION below (v1 -> v2) and re-deploy.
// ============================================================================
const VERSION = "v4";
const SHELL = `shell-${VERSION}`;
const LIBS = "firebase-libs-v1";

const ASSETS = [
  "./", "index.html", "styles.css", "app.js", "firebase-config.js", "manifest.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon-32.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== LIBS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Firebase library files (versioned URLs never change) -> cache first.
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    e.respondWith(
      caches.open(LIBS).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // Live data (Firestore / Auth) must never be cached by us.
  if (url.origin !== location.origin) return;

  // Our own files -> network first (always fresh), fall back to cache when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html")))
  );
});

// Tapping a notification: focus the open app (and open that chat), or launch it.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const group = e.notification.data && e.notification.data.group;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      if (list.length) { const c = list[0]; c.postMessage({ group }); return c.focus(); }
      return self.clients.openWindow(group ? "./?join=" + group : "./"); // ?join= just opens a chat you're already in
    })
  );
});
