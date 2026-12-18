import * as React from "react";
import { Tooltip } from "@/components/ui/tooltip";

/**
 * FIR4: a Roster word with its glossary definition on hover, focus or tap-and-hold, dotted
 * underline so people know it explains itself. The definitions load on first use.
 *
 *   <Term>LDA</Term> · <Term name="Fair First Claim">fair first claim</Term>
 */
let cache: ((t: string) => string | undefined) | null = null;

export function Term({ name, children }: { name?: string; children: React.ReactNode }) {
  const key = name ?? (typeof children === "string" ? children : "");
  const [def, setDef] = React.useState<string | undefined>(() => cache?.(key));
  const load = () => {
    if (def || !key) return;
    void import("@/lib/glossary").then((m) => {
      cache = m.define;
      setDef(m.define(key));
    });
  };
  return (
    <Tooltip content={def ?? key}>
      <span
        tabIndex={0}
        onPointerEnter={load}
        onPointerDown={load}
        onFocus={load}
        className="cursor-help underline decoration-dotted decoration-from-font underline-offset-2"
      >
        {children}
      </span>
    </Tooltip>
  );
}
