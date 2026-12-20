/**
 * Option tiles: a one-of-several choice shown as framed tiles, each with a title, a line of text
 * and a radio in the corner. From React Bits Pro onboarding-4 (its use-case picker), styled through
 * the kit's Pro classes (pro.ts, docs/adr/0054) with Roster's focus ring, touch sizes and selected-pill on top.
 * Native radios inside labels, so arrow keys, forms and screen readers work as for any radio group.
 *
 *   <OptionTiles name="kit" label="Starter kit" value={kit} onValueChange={setKit}
 *     options={[{ value: "a", title: "Medical scribes", description: "…", badge: "In use" }]} />
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { optionTile, optionTileHover, radio } from "./pro";

export interface OptionTile<T extends string> {
  value: T;
  title: string;
  description?: React.ReactNode;
  /** A short tag after the title, e.g. "In use". */
  badge?: React.ReactNode;
  disabled?: boolean;
}

export function OptionTiles<T extends string>({
  name,
  label,
  options,
  value,
  onValueChange,
  className,
}: {
  name: string;
  /** Read by screen readers as the group's name. */
  label: string;
  options: OptionTile<T>[];
  value: T | null;
  onValueChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid grid-cols-1 gap-stack sm:grid-cols-2", className)}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <label key={o.value} className={cn(optionTile, "cursor-pointer text-start", o.disabled && "cursor-not-allowed opacity-60")}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={selected}
              disabled={o.disabled}
              onChange={() => onValueChange(o.value)}
              // Joined, not cn(): tailwind-merge reads border-[var(--rb-accent)] as a width and would drop checked:border-[5px].
              className={`${radio} absolute end-4 top-4`}
            />
            <span className={cn(selected ? "selected-pill" : optionTileHover, "flex min-h-11 flex-1 flex-col gap-1 rounded-[inherit] p-4")}>
              <span className="flex flex-wrap items-center gap-inner pe-6 text-sm font-medium">
                {o.title}
                {o.badge}
              </span>
              {o.description && <span className="text-muted-foreground text-sm">{o.description}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}
