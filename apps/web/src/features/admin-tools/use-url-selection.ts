/** Opens the record named by ?id= (links from Search and the command palette, workstream 8), then clears it from the URL. */
import { useEffect } from "react";
import { useSearchParams } from "react-router";

export function useUrlSelection(select: (id: string) => void) {
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  useEffect(() => {
    if (!id) return;
    select(id);
    const next = new URLSearchParams(params);
    next.delete("id");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}
