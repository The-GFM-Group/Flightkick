/* Flightkick service worker — network-first with cache fallback.
 * Fresh content whenever the server is reachable; fully offline after first visit. */
const VERSION = "flightkick-v1.1.0";
const CORE = [
  "./",
  "index.html",
  "css/app.css",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "data/airports.js",
  "data/airlines.js",
  "data/routes.js",
  "data/world.js",
  "js/util.js",
  "js/geo.js",
  "js/data.js",
  "js/engine.js",
  "js/store.js",
  "js/seatmap.js",
  "js/mapview.js",
  "js/live.js",
  "js/schedule.js",
  "js/notify.js",
  "js/app.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.origin) return; // leave cross-origin alone
  if (url.pathname.startsWith("/api/")) return; // live proxy: always hit the network

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      // offline: serve cached copy
      .catch(() => caches.match(req, { ignoreSearch: true }))
      // navigations fall back to the cached app shell
      .then((hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : hit))
  );
});
