import * as React from "react";
import { cn } from "@/lib/utils";
import { inputBox } from "./pro";

/**
 * Text field. 16px text and 44px tall on touch screens, so phones don't zoom on focus (FRM4, ACC3).
 * Picks the right phone keyboard, autofill hint and action key from `type` when the caller didn't (FRM1 to FRM3).
 */
function Input({ className, type, inputMode, autoComplete, spellCheck, autoCapitalize, enterKeyHint, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      inputMode={inputMode ?? (type === "number" ? "decimal" : undefined)}
      autoComplete={autoComplete ?? (type === "tel" ? "tel" : type === "email" ? "email" : undefined)}
      spellCheck={spellCheck ?? (type === "email" ? false : undefined)}
      autoCapitalize={autoCapitalize ?? (type === "email" ? "none" : undefined)}
      enterKeyHint={enterKeyHint ?? (type === "search" ? "search" : undefined)}
      className={cn(
        // React Bits Pro App UI field (docs/adr/0054); Roster's heights and phone text size on top.
        inputBox,
        "rounded-control h-control px-3 py-1 placeholder:text-neutral-900/66 dark:placeholder:text-neutral-100/66 dark:[color-scheme:dark] disabled:cursor-not-allowed",
        "pointer-coarse:h-touch pointer-coarse:text-lg",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
