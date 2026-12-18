import * as React from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, CircleDot, Clock, PhoneOff, Send, XCircle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * CMP14 and TOK11: badges that say different things look different.
 * - StatusBadge: where a thing is in its life (open, assigned, requested…). Status color from the
 *   W1 status tokens plus an icon, so it reads in grayscale and for colorblind people (LOO).
 * - CountBadge: a number (waiting items). Round, neutral unless it needs attention.
 * - Tag: a plain label (a site, a skill). Outline only, never looks like a button.
 */
export type Status = "open" | "assigned" | "requested" | "draft" | "cancelled" | "late" | "callout" | "done";

const STATUS: Record<Status, { label: string; icon: LucideIcon; cls: string }> = {
  open: { label: "Open", icon: CircleDashed, cls: "bg-status-open text-status-open-foreground" },
  assigned: { label: "Assigned", icon: CheckCircle2, cls: "bg-status-assigned text-status-assigned-foreground" },
  requested: { label: "Requested", icon: Send, cls: "bg-status-requested text-status-requested-foreground" },
  draft: { label: "Draft", icon: CircleDot, cls: "bg-status-draft text-status-draft-foreground" },
  cancelled: { label: "Cancelled", icon: XCircle, cls: "bg-status-cancelled text-status-cancelled-foreground" },
  late: { label: "Late", icon: Clock, cls: "bg-status-late text-status-late-foreground" },
  callout: { label: "Call-out", icon: PhoneOff, cls: "bg-status-callout text-status-callout-foreground" },
  done: { label: "Done", icon: CheckCircle2, cls: "bg-status-done text-status-done-foreground" },
};

export const STATUSES = Object.keys(STATUS) as Status[];

export function StatusBadge({ status, children, className }: { status: Status; children?: React.ReactNode; className?: string }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span
      data-slot="status-badge"
      data-status={status}
      className={cn("inline-flex w-fit shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", s.cls, className)}
    >
      <Icon className="size-3.5" aria-hidden />
      {children ?? s.label}
    </span>
  );
}

export function CountBadge({
  count,
  tone = "neutral",
  label,
  className,
}: {
  count: number;
  /** "attention" (amber) for things that need someone; never red, which is for errors (COL4). */
  tone?: "neutral" | "attention" | "brand";
  /** Screen-reader text, e.g. "3 waiting". Defaults to the number. */
  label?: string;
  className?: string;
}) {
  return (
    <span
      data-slot="count-badge"
      aria-label={label}
      className={cn(
        "rounded-pill inline-flex h-5 min-w-5 items-center justify-center px-1.5 text-xs font-semibold tabular-nums",
        tone === "neutral" && "bg-foreground/8 text-foreground",
        tone === "attention" && "bg-warning/20 text-warning-foreground",
        tone === "brand" && "bg-brand text-brand-foreground",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function Tag({ children, icon: Icon, className }: { children: React.ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <span data-slot="tag" className={cn("text-muted-foreground inline-flex w-fit max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs break-words", className)}>
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      {children}
    </span>
  );
}

/** Warning in a row, e.g. "Overlaps another shift" (COL4: red only for errors). */
export function InlineWarning({ children, error }: { children: React.ReactNode; error?: boolean }) {
  return (
    <span className={cn("inline-flex items-start gap-1 text-xs", error ? "text-destructive" : "text-warning-foreground")}>
      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

