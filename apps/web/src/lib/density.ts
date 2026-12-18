/**
 * Row density (TYP10): one setting per person, kept on this device.
 * Compact rows suit desktop work with a mouse, comfortable rows suit touch. Until a person picks,
 * the device decides. The value lands on <html data-density>, which index.css turns into row padding.
 */
import { useSyncExternalStore } from "react";

export type Density = "compact" | "comfortable";
const KEY = "roster.density";
const listeners = new Set<() => void>();

function deviceDefault(): Density {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? "comfortable" : "compact";
}

export function getDensity(): Density {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "compact" || v === "comfortable") return v;
  } catch {
    // Private mode or storage blocked: fall back to the device default.
  }
  return deviceDefault();
}

export function applyDensity(d: Density = getDensity()) {
  document.documentElement.dataset.density = d;
}

export function setDensity(d: Density) {
  try {
    localStorage.setItem(KEY, d);
  } catch {
    // Still applies for this visit.
  }
  applyDensity(d);
  listeners.forEach((l) => l());
}

export function useDensity(): [Density, (d: Density) => void] {
  const d = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getDensity,
    () => "compact" as Density,
  );
  return [d, setDensity];
}
