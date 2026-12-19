import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * TYP9: names and sites wrap to two lines instead of being cut with an ellipsis (a phone can't show
 * a hover tooltip). Only past two lines is the rest hidden, and the full text stays readable to
 * screen readers. Use Extra for the less important bits that may truncate.
 */
export function NameText({ className, lines = 2, ...props }: React.ComponentProps<"span"> & { lines?: 1 | 2 | 3 }) {
  return (
    <span
      className={cn("min-w-0 break-words [overflow-wrap:anywhere]", lines === 1 ? "line-clamp-1" : lines === 2 ? "line-clamp-2" : "line-clamp-3", className)}
      {...props}
    />
  );
}

/** Secondary text that may be cut short on one line (a detail, not the name). */
export function Extra({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cn("text-muted-foreground min-w-0 truncate text-xs", className)} {...props} />;
}

/**
 * TYP8: a shift (or any event) as when / who / where on their own lines, time in bold, instead of
 * one dot-joined string. Pass what you have; empty lines are skipped.
 *
 *   <ShiftSummary date="Fri, Dec 18" time="8:00 AM to 5:00 PM" who="Dr. Jordan Patel" where="Central Hospital ED" />
 */
export function ShiftSummary({
  date,
  time,
  who,
  where,
  extra,
  className,
}: {
  date?: React.ReactNode;
  time?: React.ReactNode;
  who?: React.ReactNode;
  where?: React.ReactNode;
  extra?: React.ReactNode;
  className?: string;
}) {
  return (
    <div data-slot="shift-summary" className={cn("grid min-w-0 gap-0.5 text-sm leading-snug", className)}>
      {(date || time) && (
        <div className="flex flex-wrap items-baseline gap-x-2">
          {time && <span className="font-semibold tabular-nums">{time}</span>}
          {date && <span className="text-muted-foreground">{date}</span>}
        </div>
      )}
      {who && <NameText>{who}</NameText>}
      {where && <NameText className="text-muted-foreground">{where}</NameText>}
      {extra}
    </div>
  );
}

/**
 * Design critique R6: a gap worth filling ("Nobody set", "None", "Not on file"). Plain text with a
 * small amber dot, so red stays for errors and the page's real problems stand out.
 */
export function Missing({ className, children, ...props }: React.ComponentProps<"span">) {
  return (
    <span className={cn("text-muted-foreground inline-flex items-center gap-1.5", className)} {...props}>
      <span className="bg-warning size-1.5 shrink-0 rounded-full" aria-hidden />
      {children}
    </span>
  );
}
