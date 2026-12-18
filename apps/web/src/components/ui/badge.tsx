import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-control border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-inner",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        /** Errors only (COL4). For counts and urgency use `attention`. */
        destructive: "border-transparent bg-destructive text-white",
        success: "border-transparent bg-success/15 text-success",
        warning: "border-transparent bg-warning/15 text-warning-foreground",
        /** Needs attention: counts of things waiting, due soon (COL4). */
        attention: "border-transparent bg-warning/15 text-warning-foreground",
        info: "border-transparent bg-info/12 text-info-foreground",
        outline: "text-foreground",
        brand: "border-transparent bg-brand/12 text-brand",
        // Status colors by meaning (TOK11). The kit's StatusBadge adds the icon for each.
        open: "border-transparent bg-status-open text-status-open-foreground",
        assigned: "border-transparent bg-status-assigned text-status-assigned-foreground",
        requested: "border-transparent bg-status-requested text-status-requested-foreground",
        draft: "border-dashed border-status-draft-foreground/40 bg-status-draft text-status-draft-foreground",
        cancelled: "border-transparent bg-status-cancelled text-status-cancelled-foreground line-through",
        late: "border-transparent bg-status-late text-status-late-foreground",
        callout: "border-transparent bg-status-callout text-status-callout-foreground",
        done: "border-transparent bg-status-done text-status-done-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";
  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

/** A time off request's status as a status color (TOK11). */
function timeOffStatusVariant(status: "finding_coverage" | "pending_leave" | "approved" | "withdrawn" | "denied"): BadgeVariant {
  return status === "approved" ? "success" : status === "finding_coverage" ? "open" : status === "pending_leave" ? "requested" : "cancelled";
}

export { Badge, badgeVariants, timeOffStatusVariant, type BadgeVariant };
