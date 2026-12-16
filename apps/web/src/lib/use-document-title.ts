import { useEffect } from "react";

/** Sets the browser tab and installed-app window title, e.g. "Calendar · Roster". */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Roster` : "Roster";
  }, [title]);
}
