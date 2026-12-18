import * as React from "react";
import { cn } from "@/lib/utils";

/** Native checkbox styled to the theme (no Radix dependency). 16px with a mouse, 20px on touch (ACC3). */
function Checkbox({ className, ...props }: Omit<React.ComponentProps<"input">, "type">) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn(
        "border-input accent-primary size-4 pointer-coarse:size-5 shrink-0 cursor-pointer rounded-[4px] border disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Checkbox };
