import { useCallback, useEffect, useRef, useState } from "react";

/**
 * FRM15: autosave long text locally (notices, templates, emails, chat). A call or a reload no
 * longer loses what was typed: the draft is kept in this browser and offered back next time.
 *
 *   const draft = useDraft("notice:new", body);
 *   {draft.saved && <DraftRestore onRestore={() => setBody(draft.saved!)} onDiscard={draft.clear} />}
 *   …after sending: draft.clear()
 *
 * Drafts stay on this device only and expire after 7 days. Don't use it for anything that must not
 * stay in the browser.
 */
const PREFIX = "roster.draft.";
const TTL = 7 * 86_400_000;

function read(key: string): string | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { text, at } = JSON.parse(raw) as { text: string; at: number };
    if (Date.now() - at > TTL) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

export function useDraft(key: string, value: string, { delay = 600 }: { delay?: number } = {}) {
  // What was saved before this visit; offered once, until restored or discarded.
  const [saved, setSaved] = useState<string | null>(() => {
    const t = read(key);
    return t && t !== value ? t : null;
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = window.setTimeout(() => {
      try {
        if (value.trim()) localStorage.setItem(PREFIX + key, JSON.stringify({ text: value, at: Date.now() }));
        else localStorage.removeItem(PREFIX + key);
      } catch {
        /* storage full or private mode */
      }
    }, delay);
    return () => window.clearTimeout(t);
  }, [key, value, delay]);
  const clear = useCallback(() => {
    setSaved(null);
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      /* ignore */
    }
  }, [key]);
  const dismiss = useCallback(() => setSaved(null), []);
  return { saved, clear, dismiss };
}

// ---- Whole forms (EVE7, docs/adr/0043) --------------------------------------------------------

const FORM_PREFIX = "roster.draft.form.";

function readForm<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(FORM_PREFIX + key);
    if (!raw) return null;
    const { value, at } = JSON.parse(raw) as { value: T; at: number };
    if (Date.now() - at > TTL) {
      localStorage.removeItem(FORM_PREFIX + key);
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

/**
 * EVE7: never lose a half-filled form. Keeps a long form's fields in this browser while it's
 * open and offers them back the next time it opens, until it's sent.
 *
 *   const draft = useFormDraft("new-shift", form, { enabled: open });
 *   {draft.saved && <DraftRestore what="new shift" onRestore={() => setForm(draft.restore())} onDiscard={draft.discard} />}
 *   …after saving: draft.clear()
 *
 * Only what the person changed is kept: the form as it opened is the starting point. Drafts stay
 * on this device and expire after 7 days. Don't use it for passwords or anything that must not stay in the browser.
 */
export function useFormDraft<T>(key: string, value: T | null | undefined, { enabled = true, delay = 600 }: { enabled?: boolean; delay?: number } = {}) {
  const [saved, setSaved] = useState<T | null>(null);
  const baseline = useRef<string | null>(null);
  const savedRef = useRef<T | null>(null);

  // Opening: look for a draft from before; the form as it opens is the baseline.
  useEffect(() => {
    baseline.current = null;
    const found = enabled ? readForm<T>(key) : null;
    savedRef.current = found;
    setSaved(found);
  }, [key, enabled]);

  useEffect(() => {
    if (!enabled || value == null) return;
    const json = JSON.stringify(value);
    if (baseline.current === null) {
      baseline.current = json;
      return;
    }
    const t = window.setTimeout(() => {
      try {
        // Nothing changed after all: keep any earlier draft rather than an empty one.
        if (json === baseline.current) return;
        localStorage.setItem(FORM_PREFIX + key, JSON.stringify({ value, at: Date.now() }));
      } catch {
        /* storage full or private mode */
      }
    }, delay);
    return () => window.clearTimeout(t);
  }, [key, value, enabled, delay]);

  const clear = useCallback(() => {
    setSaved(null);
    savedRef.current = null;
    try {
      localStorage.removeItem(FORM_PREFIX + key);
    } catch {
      /* ignore */
    }
  }, [key]);
  /** The saved fields, once; the banner goes away. */
  const restore = useCallback((): T => {
    const v = savedRef.current as T;
    setSaved(null);
    return v;
  }, []);
  return { saved, restore, clear, discard: clear };
}
