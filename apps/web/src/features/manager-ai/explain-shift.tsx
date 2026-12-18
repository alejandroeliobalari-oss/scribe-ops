/** Explain this shift (AI6, docs/adr/0031): what happened to a Shift, in the admin shift dialog. Collapsed until asked. */
import { useState } from "react";
import { History, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useShiftStory } from "./api";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ExplainShift({ shiftId }: { shiftId: string }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const story = useShiftStory(shiftId, open);
  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} className="text-muted-foreground -ml-2">
        <History /> Explain this shift
      </Button>
    );
  }
  const events = story.data?.events ?? [];
  const shown = all ? events : events.slice(-6);
  return (
    <section aria-label="What happened to this shift" className="space-y-2 rounded-control border p-2.5">
      <h4 className="text-muted-foreground flex items-center gap-inner text-xs font-medium">
        <History className="size-3.5" /> What happened to this shift
      </h4>
      {story.isPending ? (
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : story.isError ? (
        <p role="alert" className="text-destructive text-sm">Couldn't load this shift's history. Try again.</p>
      ) : (
        <>
          <p className="text-sm">{story.data!.summary}</p>
          {story.data!.byAi && (
            <p className="text-muted-foreground flex items-center gap-inner text-xs">
              <Sparkles className="size-3" aria-hidden /> Worded by AI from the events below.
            </p>
          )}
          <ol className="text-muted-foreground space-y-0.5 border-l pl-3 text-xs" aria-label="Events">
            {shown.map((e, i) => (
              <li key={i}>
                <span className="tabular-nums">{when(e.at)}</span> · {e.who} {e.what}
              </li>
            ))}
          </ol>
          {events.length > shown.length && (
            <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => setAll(true)}>
              Show all {events.length} events
            </Button>
          )}
        </>
      )}
    </section>
  );
}
