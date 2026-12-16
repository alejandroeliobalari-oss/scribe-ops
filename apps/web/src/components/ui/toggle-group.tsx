import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Single- or multi-select segmented control with the shadcn/ui ToggleGroup look
 * (outline variant), without the Radix dependency.
 */
function ToggleGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div role="group" data-slot="toggle-group" className={cn("inline-flex w-fit items-center rounded-md border shadow-xs", className)} {...props} />;
}

function ToggleGroupItem({
  pressed,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "type"> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-state={pressed ? "on" : "off"}
      data-slot="toggle-group-item"
      className={cn(
        "hover:bg-muted hover:text-foreground text-muted-foreground inline-flex h-8 min-w-8 items-center justify-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap outline-none transition-colors",
        "border-l first:rounded-l-md first:border-l-0 last:rounded-r-md focus-visible:ring-ring/50 focus-visible:z-10 focus-visible:ring-[3px]",
        "data-[state=on]:bg-primary/10 data-[state=on]:text-primary data-[state=on]:hover:bg-primary/15 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
