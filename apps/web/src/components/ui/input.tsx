import * as React from "react";
import { cn } from "@/lib/utils";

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
        "placeholder:text-muted-foreground border-input rounded-control flex h-control w-full min-w-0 border bg-transparent px-3 py-1 text-sm transition-[color,border-color] duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        "pointer-coarse:h-touch pointer-coarse:text-lg",
        "focus-visible:border-ring",
        "aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
