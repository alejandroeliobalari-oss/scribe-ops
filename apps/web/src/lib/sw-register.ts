/**
 * Registers the service worker (public/sw.js): offline schedule for the scribe portal (MOB2) and
 * push notifications (sw-push.js). Production builds only, so the Vite dev server is never served
 * stale files.
 *
 * Also (W3): tells the page when a new version is ready (PUB7), so the shell can offer "Reload"
 * instead of the installed app quietly showing an old screen, and keeps the browser's install
 * offer so managers can install Roster from the account menu (PUB6).
 */
const UPDATE_EVENT = "roster:update-ready";
let updateReady = false;

/** True once a newer version of Roster has been installed in the background. */
export const isUpdateReady = () => updateReady;

function announceUpdate() {
  if (updateReady) return;
  updateReady = true;
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

export function onUpdateReady(cb: () => void): () => void {
  window.addEventListener(UPDATE_EVENT, cb);
  return () => window.removeEventListener(UPDATE_EVENT, cb);
}

export function registerServiceWorker(): void {
  captureInstallPrompt();
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  // A page that started without a worker gets its first one silently; only a replacement is news.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) announceUpdate();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) announceUpdate();
        // Look for a new version every 30 minutes and whenever the app comes back to the front.
        const check = () => reg.update().catch(() => undefined);
        setInterval(check, 30 * 60_000);
        document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
      })
      .catch(() => undefined);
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

// ---- Install offer (PUB6) ----------------------------------------------------------------------

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installPrompt: InstallPromptEvent | null = null;
const INSTALL_EVENT = "roster:install-available";

function captureInstallPrompt() {
  // Not prevented: the browser's own offer still shows where it would; we only keep the event so
  // the account menu can offer the same thing later.
  window.addEventListener("beforeinstallprompt", (e) => {
    installPrompt = e as InstallPromptEvent;
    window.dispatchEvent(new Event(INSTALL_EVENT));
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    window.dispatchEvent(new Event(INSTALL_EVENT));
  });
}

/** Whether the browser will install Roster if asked now. */
export const canInstall = () => !!installPrompt;

export function onInstallChange(cb: () => void): () => void {
  window.addEventListener(INSTALL_EVENT, cb);
  return () => window.removeEventListener(INSTALL_EVENT, cb);
}

/** Shows the browser's install dialog. Resolves true when the person installed it. */
export async function promptInstall(): Promise<boolean> {
  const p = installPrompt;
  if (!p) return false;
  await p.prompt();
  const { outcome } = await p.userChoice;
  installPrompt = null;
  window.dispatchEvent(new Event(INSTALL_EVENT));
  return outcome === "accepted";
}

/** Running as the installed app (no browser bar). */
export const isInstalled = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
