import * as React from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * MOT8: a small "Saving…" then "Saved" beside a tick or switch that saves on its own, gone after two
 * seconds. Feed it a mutation's status ("pending", "success", "error", "idle").
 *
 *   <Switch … /> <SaveStatus status={save.status} />
 */
export function SaveStatus({ status, className }: { status: "idle" | "pending" | "success" | "error"; className?: string }) {
  const [visible, setVisible] = React.useState(status);
  React.useEffect(() => {
    setVisible(status);
    if (status !== "success") return;
    const t = window.setTimeout(() => setVisible("idle"), 2000);
    return () => window.clearTimeout(t);
  }, [status]);
  return (
    <span role="status" className={cn("inline-flex min-w-14 items-center gap-1 text-xs", className)}>
      {visible === "pending" && (
        <span className="text-muted-foreground inline-flex items-center gap-1">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving…
        </span>
      )}
      {visible === "success" && (
        <span className="text-success animate-in fade-in-0 inline-flex items-center gap-1">
          <Check className="size-3.5" aria-hidden /> Saved
        </span>
      )}
      {visible === "error" && (
        <span className="text-destructive inline-flex items-center gap-1">
          <AlertCircle className="size-3.5" aria-hidden /> Not saved
        </span>
      )}
    </span>
  );
}
