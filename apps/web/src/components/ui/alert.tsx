import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Boxed notices. CMP15: "setup" is a neutral prompt to finish setting something up ("Google isn't
 * connected"), with its button in `action`; keep "warning" (amber) for real warnings such as the
 * patient-information notice, and "destructive" for errors.
 */
const alertVariants = cva(
  "relative w-full rounded-[var(--rb-r-lg,10px)] border px-4 py-3 text-[14px]/[20px] grid has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] grid-cols-[0_1fr] has-[>svg]:gap-x-3 gap-y-0.5 items-start [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-white text-neutral-900 border-neutral-900/10 dark:bg-neutral-900 dark:text-neutral-100 dark:border-neutral-100/14", // React Bits Pro App UI alert
        setup: "bg-muted/60 text-foreground [&>svg]:text-muted-foreground",
        warning: "border-warning/40 bg-warning/10 text-warning-foreground",
        info: "border-info/30 bg-info/8 text-info-foreground",
        destructive: "border-destructive/40 text-destructive bg-destructive/5 [&>svg]:text-current",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Alert({
  className,
  variant,
  action,
  children,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants> & { action?: React.ReactNode }) {
  // Only errors interrupt a screen reader; static warnings (like the no-patient-info notice) are read in place.
  return (
    <div data-slot="alert" role={variant === "destructive" ? "alert" : undefined} className={cn(alertVariants({ variant }), className)} {...props}>
      {children}
      {action && <div className="col-start-2 mt-2 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}
function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="alert-title" className={cn("col-start-2 min-h-4 font-[450] tracking-tight", className)} {...props} />;
}
function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="alert-description" className={cn("col-start-2 grid max-w-[70ch] justify-items-start gap-1 text-sm leading-normal", className)} {...props} />;
}

export { Alert, AlertTitle, AlertDescription, alertVariants };
