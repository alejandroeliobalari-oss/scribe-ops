/**
 * Feature usage (TRU2, docs/adr/0044): the shells tell Roster which page is open, once per page
 * per day per device. Nothing else is sent and nothing goes to a third party.
 */
import { useEffect } from "react";
import { useLocation } from "react-router";
import { orgToday, type UsageArea } from "@scribe-ops/shared";
import { post } from "@/lib/api";

const sent = new Set<string>();

/** Records a view of `page` (a nav or portal tab id) once a day. Never throws. */
export function recordPageView(area: UsageArea, page: string | null | undefined): void {
  if (!page || !/^[a-z0-9-]{1,40}$/.test(page)) return;
  const key = `roster.usage.${orgToday()}.${area}.${page}`;
  if (sent.has(key)) return;
  sent.add(key);
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
    // Tidy yesterday's keys now and then.
    if (Math.random() < 0.1) {
      for (const k of Object.keys(localStorage)) if (k.startsWith("roster.usage.") && !k.startsWith(`roster.usage.${orgToday()}`)) localStorage.removeItem(k);
    }
  } catch {
    /* private mode: the in-memory set still keeps it to one a session */
  }
  post("/api/follow-up/usage/view", { area, page }).catch(() => undefined);
}

/** Call in a shell with a function from path to page id. */
export function usePageViews(area: UsageArea, pageOf: (pathname: string, search: string) => string | null | undefined) {
  const { pathname, search } = useLocation();
  useEffect(() => {
    recordPageView(area, pageOf(pathname, search));
    // pageOf is a module-level function in every shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, pathname, search]);
}
