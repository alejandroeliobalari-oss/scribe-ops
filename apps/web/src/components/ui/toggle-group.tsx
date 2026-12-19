import * as React from "react";
import { cn } from "@/lib/utils";
import { segment, segmentedTrack } from "./pro";

/**
 * Single- or multi-select control, without the Radix dependency (CMP5):
 * - "segmented" (default): view switches, e.g. Week / Day / List.
 * - "pills": filters, e.g. All / Open / Mine. Selected pills use the shared selected style (COL5).
 * 44px tall on touch screens.
 */
type Variant = "segmented" | "pills";
const VariantContext = React.createContext<Variant>("segmented");

function ToggleGroup({ className, variant = "segmented", ...props }: React.ComponentProps<"div"> & { variant?: Variant }) {
  return (
    <VariantContext.Provider value={variant}>
      <div
        role="group"
        data-slot="toggle-group"
        data-variant={variant}
        className={cn(
          variant === "segmented" ? cn(segmentedTrack, "items-center") : "flex flex-wrap items-center gap-1.5",
          className,
        )}
        {...props}
      />
    </VariantContext.Provider>
  );
}

function ToggleGroupItem({
  pressed,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "type"> & { pressed: boolean }) {
  const variant = React.useContext(VariantContext);
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-state={pressed ? "on" : "off"}
      data-slot="toggle-group-item"
      className={cn(
        "inline-flex min-w-8 items-center justify-center gap-1.5 text-sm font-medium whitespace-nowrap transition-colors pointer-coarse:h-10 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
        variant === "segmented" &&
          // React Bits Pro App UI segmented control (docs/adr/0054); it marks the choice with aria-checked, ours with aria-pressed.
          cn(segment, "h-[1.875rem] px-2.5 data-[state=on]:bg-white data-[state=on]:text-neutral-900 data-[state=on]:shadow-[0_1px_2px_rgb(0_0_0/0.1)] dark:data-[state=on]:bg-neutral-800 dark:data-[state=on]:text-neutral-100"),
        variant === "pills" &&
          "text-muted-foreground hover:bg-accent hover:text-foreground rounded-pill h-8 border px-3 pointer-coarse:h-11 data-[state=on]:selected-pill data-[state=on]:border-transparent",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
