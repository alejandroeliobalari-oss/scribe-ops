import * as React from "react";
import { cn } from "@/lib/utils";

/** Multi-line text. 16px on touch screens so phones don't zoom on focus (FRM4). */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-muted-foreground focus-visible:border-ring aria-invalid:border-destructive rounded-control flex field-sizing-content min-h-16 w-full resize-y border bg-transparent px-3 py-2 text-sm leading-normal transition-[color,border-color] duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        "pointer-coarse:text-lg",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
