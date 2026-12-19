/**
 * Design critique R2 (docs/design/critique-2026-12-19.md): the row of links between pages that
 * share a menu entry (MenuSections, EVE1) sits under the page's own heading, not above it, so a
 * page reads "Calendar" first and then "Calendar · Regular schedules" as a section switcher.
 *
 * AppShell puts the row here; PageHeader claims it and draws it under the header. A page without a
 * PageHeader (Chat) leaves it unclaimed and AppShell draws it at the top as before.
 */
import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";

export interface PageChrome {
  sections: ReactNode;
  claim: () => () => void;
}

export const PageChromeContext = createContext<PageChrome | null>(null);

/** Takes the page links row for this page; returns it to draw, or null. */
export function useClaimSections(): ReactNode {
  const chrome = useContext(PageChromeContext);
  const claim = chrome?.claim;
  useLayoutEffect(() => claim?.(), [claim]);
  return chrome?.sections ?? null;
}
