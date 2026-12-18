import { useEffect, useSyncExternalStore } from "react";

/**
 * Sets the browser tab and installed-app window title, e.g. "Calendar · Roster". The admin shell
 * adds the number of approvals waiting in front, "(3) Approvals · Roster" (SHL13), and shows the
 * same page name in the phone header (SHL3).
 */
let pageTitle: string | undefined;
let waiting = 0;
const listeners = new Set<() => void>();

function render() {
  document.title = `${waiting > 0 ? `(${waiting > 99 ? "99+" : waiting}) ` : ""}${pageTitle ? `${pageTitle} · ` : ""}Roster`;
}

export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    pageTitle = title;
    render();
    listeners.forEach((l) => l());
  }, [title]);
}

/** The admin shell's count of things waiting for this person (0 hides it). */
export function setTitleCount(n: number) {
  if (n === waiting) return;
  waiting = n;
  render();
}

/** The current page's title, as its PageHeader set it. */
export function usePageTitle(): string | undefined {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pageTitle,
    () => undefined,
  );
}
