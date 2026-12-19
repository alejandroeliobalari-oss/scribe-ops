import * as React from "react";
import { cn } from "@/lib/utils";
import { switchThumb, switchTrack } from "./pro";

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
        // React Bits Pro App UI switch (docs/adr/0054); larger on touch with a 44px tap area (ACC3).
        switchTrack,
        "peer pointer-coarse:h-6 pointer-coarse:w-11 after:absolute after:-inset-y-2.5 after:-inset-x-1 after:content-['']",
        className,
      )}
      {...props}
    >
      <span
        data-slot="switch-thumb"
        className={cn(switchThumb, "pointer-coarse:size-5 pointer-coarse:group-aria-checked:translate-x-5")}
      />
    </button>
  );
}

export { Switch };
