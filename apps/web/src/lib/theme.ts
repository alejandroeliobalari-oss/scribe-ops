/**
 * Light, dark or system theme (COL1), one choice per person on this device. "System" follows the
 * phone or computer setting. The installed app's status bar color follows the theme too (COL9).
 */
import { useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "system";
const KEY = "roster.theme";
const listeners = new Set<() => void>();
const media = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;

export function getTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    // Storage blocked: follow the system.
  }
  return "system";
}

/** Whether the page is dark right now. */
export const isDark = (choice: ThemeChoice = getTheme()) => choice === "dark" || (choice === "system" && !!media?.matches);

export function applyTheme(choice: ThemeChoice = getTheme()) {
  const dark = isDark(choice);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  // The Android status bar and title bar (COL9): read the page background so it always matches.
  requestAnimationFrame(() => {
    const bg = getComputedStyle(document.body).backgroundColor;
    if (!bg) return;
    // index.html ships one tag per system setting; a personal choice overrides both.
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    if (!metas.length) {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = bg;
      document.head.appendChild(meta);
    }
    metas.forEach((m) => {
      m.removeAttribute("media");
      m.content = bg;
    });
  });
}

export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Still applies for this visit.
  }
  applyTheme(choice);
  listeners.forEach((l) => l());
}

/** Applies the saved theme now and follows system changes while "System" is chosen. */
export function initTheme() {
  applyTheme();
  media?.addEventListener("change", () => {
    if (getTheme() === "system") applyTheme("system");
  });
  // Another tab changed it.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      applyTheme();
      listeners.forEach((l) => l());
    }
  });
}

export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const t = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getTheme,
    () => "system" as ThemeChoice,
  );
  return [t, setTheme];
}
