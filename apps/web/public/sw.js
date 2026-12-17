/*
 * Roster service worker (workstream 5 owns this file; workstream 6 owns sw-push.js).
 *
 * Offline schedule (MOB2): the app shell and the scribe's own schedule are kept, so the portal
 * still opens in a basement clinic with no signal. Only GET requests are cached, and only these
 * read-only endpoints; sign-out clears the data cache (see src/lib/sw-register.ts).
 */
try {
  // Push, notificationclick and badge listeners (workstream 6). Missing until that ships.
  importScripts("/sw-push.js");
} catch (_) {
  /* no push handlers yet */
}

const SHELL = "roster-shell-v1";
const DATA = "roster-data-v1";
/** API reads that work offline: who I am and my own schedule. */
const OFFLINE_API = ["/api/me", "/api/portal/shifts", "/api/portal/prep", "/api/portal/hours"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "roster:clear-data") event.waitUntil(caches.delete(DATA));
});

/** Network first; on failure, the last good copy. */
async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(fallbackUrl ?? request, res.clone());
    // Signed out (or another user): never answer from someone else's copy.
    else if (res.status === 401 || res.status === 403) await cache.delete(fallbackUrl ?? request);
    return res;
  } catch (err) {
    const hit = await cache.match(fallbackUrl ?? request);
    if (hit) return hit;
    throw err;
  }
}

/** Cache first, for content-hashed build files that never change. */
async function cacheFirst(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // The API may live on another origin; match it by path.
  if (OFFLINE_API.includes(url.pathname)) {
    event.respondWith(networkFirst(req, DATA));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(networkFirst(req, SHELL, "/"));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fonts/")) event.respondWith(cacheFirst(req));
});
