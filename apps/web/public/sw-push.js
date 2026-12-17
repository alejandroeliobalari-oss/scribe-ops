/*
 * Push handlers for Roster's service worker (workstream 6, docs/adr/0013). Loaded by sw.js
 * with importScripts("/sw-push.js"); sw.js itself (install, offline caching) belongs to the
 * scribe portal workstream.
 *
 * Each push carries one notification (see PushPayload in packages/shared/src/messaging.ts).
 * Tapping it opens Roster at its link; Approve/Deny buttons call the API with the user's
 * session and mark the notification handled, without opening the app.
 */
/* eslint-env serviceworker */

self.addEventListener("push", (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  const title = (data && data.title) || "Roster";
  const actions = (data && data.actions) || [];
  const options = {
    body: (data && data.body) || (data ? "" : "You have a new notification."),
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: (data && data.id) || "roster",
    renotify: !!(data && data.urgent),
    requireInteraction: !!(data && (data.urgent || actions.length)),
    data: { id: data && data.id, link: (data && data.link) || "/", actions },
    actions: actions.slice(0, 2).map((a) => ({ action: a.action, title: a.title })),
  };
  const badge = data && typeof data.badge === "number" ? data.badge : null;
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      badge !== null && self.navigator && "setAppBadge" in self.navigator ? self.navigator.setAppBadge(badge).catch(() => undefined) : undefined,
    ]),
  );
});

async function post(path) {
  const res = await fetch(path, { method: "POST", credentials: "include", headers: { "content-type": "application/json" } });
  return res;
}

async function openApp(link) {
  const url = new URL(link || "/", self.location.origin).href;
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const w of wins) {
    if (new URL(w.url).origin === self.location.origin && "focus" in w) {
      await w.focus();
      if ("navigate" in w) return w.navigate(url).catch(() => undefined);
      return undefined;
    }
  }
  return self.clients.openWindow(url);
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = n.data || {};
  n.close();
  const chosen = (data.actions || []).find((a) => a.action === event.action);
  event.waitUntil(
    (async () => {
      if (!chosen) {
        if (data.id) await post(`/api/notifications/${data.id}/read`).catch(() => undefined);
        return openApp(data.link);
      }
      // Approve/Deny straight from the notification (MOB1).
      const res = await post(chosen.path).catch(() => null);
      if (res && res.ok) {
        if (data.id) await post(`/api/notifications/${data.id}/handled`).catch(() => undefined);
        return self.registration.showNotification(chosen.action === "approve" ? "Approved" : "Denied", {
          body: n.body,
          icon: "/icon-192.png",
          tag: `${data.id || "roster"}-done`,
        });
      }
      // Already handled elsewhere, signed out, or offline: open the app so they can see why.
      return openApp(data.link);
    })(),
  );
});

// The browser rotated the subscription: hand the new one to the API.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const keyRes = await fetch("/api/notifications/push/key", { credentials: "include" });
      const { publicKey } = await keyRes.json();
      if (!publicKey) return;
      const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
      const raw = atob((publicKey + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch("/api/notifications/push/subscribe", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
    })().catch(() => undefined),
  );
});
