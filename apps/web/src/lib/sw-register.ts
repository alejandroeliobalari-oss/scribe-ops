/**
 * Registers the service worker (public/sw.js): offline schedule for the scribe portal (MOB2)
 * and, once workstream 6 ships sw-push.js, push notifications. Production builds only, so the
 * Vite dev server is never served stale files.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

/** Drops the cached schedule, so the next person on this device sees none of it. */
export async function clearOfflineData(): Promise<void> {
  try {
    navigator.serviceWorker?.controller?.postMessage("roster:clear-data");
    if ("caches" in window) await caches.delete("roster-data-v1");
  } catch {
    /* nothing cached */
  }
}
