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
