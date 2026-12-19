/**
 * Portal translations (POR6, workstream 5). The scribe portal only, for now. Strings are the
 * English text itself, run through t(); Spanish lives in i18n-es.ts and anything missing falls
 * back to English. Placeholders look like {name}. The choice is saved on this device.
 *
 * Spanish was drafted by AI: a native speaker on the team should review i18n-es.ts.
 */
import { dateFormat } from "@scribe-ops/shared";
import { useSyncExternalStore } from "react";

// Spanish loads only for people who use it (MOB3 speed pass, docs/adr/0033): it is ~30 KB.
let ES: Record<string, string> = {};
let esLoading: Promise<void> | null = null;
/** Loads the Spanish strings once; resolves at once when they are already here. */
export function loadSpanish(): Promise<void> {
  esLoading ??= import("./i18n-es").then((m) => {
    ES = m.ES;
  });
  return esLoading;
}
/** Before the first render: Spanish speakers wait for their strings so English doesn't flash. */
export function localeReady(): Promise<void> {
  return current === "es" ? loadSpanish().catch(() => undefined) : Promise.resolve();
}

export type Locale = "en" | "es";
export const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];
const KEY = "roster.locale";
const listeners = new Set<() => void>();

function initial(): Locale {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "es") return saved;
  } catch {
    /* storage blocked */
  }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
}

let current: Locale = initial();

export function getLocale(): Locale {
  return current;
}

export function setLocale(l: Locale): void {
  // Switch once the Spanish strings are here, so the page never shows half-translated.
  if (l === "es") void loadSpanish().then(() => applyLocale(l), () => applyLocale(l));
  else applyLocale(l);
}

function applyLocale(l: Locale): void {
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* storage blocked */
  }
  document.documentElement.lang = l;
  for (const f of listeners) f();
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, getLocale);
}

export type Vars = Record<string, string | number>;

/** Translate English text into the current locale and fill {placeholders}. */
export function translate(locale: Locale, text: string, vars?: Vars): string {
  const s = locale === "es" ? (ES[text] ?? text) : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** t() for the current locale; re-renders the component when the locale changes. */
export function useT(): (text: string, vars?: Vars) => string {
  const locale = useLocale();
  return (text, vars) => translate(locale, text, vars);
}

/** Picks the singular or plural English text by count, then translates it. */
export function plural(t: (s: string, v?: Vars) => string, n: number, one: string, many: string): string {
  return t(n === 1 ? one : many, { n });
}

/** The BCP 47 tag for Intl formatting. */
export const intlLocale = (l: Locale) => (l === "es" ? "es-US" : "en-US");

/** "Mon, Jan 4" (or "lun, 4 ene") for a YYYY-MM-DD date. */
export function fmtDay(locale: Locale, date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  return dateFormat(intlLocale(locale), { ...opts, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** "8:00 AM" in a timezone. */
export function fmtTime(locale: Locale, iso: string, timeZone: string): string {
  return dateFormat(intlLocale(locale), { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(iso));
}

if (typeof document !== "undefined") document.documentElement.lang = current;

/** "Mon, Jan 4 · 8:00 AM – 4:00 PM" in the Site's timezone, in the current language. */
export function fmtShiftWhen(locale: Locale, s: { startsAt: string; endsAt: string; siteTimezone: string }): string {
  const day = dateFormat(intlLocale(locale), { weekday: "short", month: "short", day: "numeric", timeZone: s.siteTimezone }).format(new Date(s.startsAt));
  return `${day} · ${fmtTime(locale, s.startsAt, s.siteTimezone)} – ${fmtTime(locale, s.endsAt, s.siteTimezone)}`;
}
