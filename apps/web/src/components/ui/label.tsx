import * as React from "react";
import { cn } from "@/lib/utils";

/** Field label: 13px medium (TYP3, TYP5). */
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label data-slot="label" className={cn("flex items-center gap-stack text-sm leading-snug font-medium select-none group-data-[disabled=true]:opacity-50 has-[:disabled]:opacity-60", className)} {...props} />;
}

export { Label };
