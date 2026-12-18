import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * shadcn-style Switch without Radix: a button with role="switch".
 * On touch screens it is larger and its tap area reaches 44px (ACC3).
 */
function Switch({
  checked,
  onCheckedChange,
  className,
  disabled,
  ...props
}: Omit<React.ComponentProps<"button">, "onChange"> & { checked: boolean; onCheckedChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-slot="switch"
      data-state={checked ? "checked" : "unchecked"}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "peer relative inline-flex h-5 w-9 shrink-0 items-center rounded-pill border border-transparent transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        "pointer-coarse:h-6 pointer-coarse:w-11 after:absolute after:-inset-y-2.5 after:-inset-x-1 after:content-['']",
        checked ? "bg-primary" : "bg-input",
        className,
      )}
      {...props}
    >
      <span
        data-slot="switch-thumb"
        className={cn(
          "bg-background pointer-events-none block size-4 rounded-pill shadow-raised ring-0 transition-transform duration-fast pointer-coarse:size-5",
          checked ? "translate-x-4 pointer-coarse:translate-x-5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export { Switch };
