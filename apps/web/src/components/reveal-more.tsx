import type { useRevealMore } from "@/lib/long-list";

/** The end of a list drawn in batches (useRevealMore): loads the next batch on approach, or all at once. */
export function RevealMore({ reveal, total, noun }: { reveal: ReturnType<typeof useRevealMore>; total: number; noun: string }) {
  if (!reveal.more) return null;
  return (
    <div ref={reveal.ref} className="text-muted-foreground px-4 py-3 text-xs" data-print="hide">
      Showing {reveal.shown} of {total} {noun}.{" "}
      <button type="button" className="text-link font-medium" onClick={reveal.showAll}>
        Show all
      </button>
    </div>
  );
}
