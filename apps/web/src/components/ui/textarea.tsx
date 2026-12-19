import * as React from "react";
import { cn } from "@/lib/utils";
import { textareaClass } from "./pro";

/** Multi-line text. 16px on touch screens so phones don't zoom on focus (FRM4). */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        // React Bits Pro App UI textarea (docs/adr/0054), still resizable and without its height cap.
        textareaClass,
        "aria-invalid:border-destructive rounded-control min-h-16 max-h-none min-w-0 resize-y leading-normal",
        "pointer-coarse:text-lg",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
