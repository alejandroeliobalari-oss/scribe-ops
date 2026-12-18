import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex max-w-full items-center justify-center gap-stack text-center leading-tight rounded-control text-sm font-medium transition-[box-shadow,transform] duration-fast ease-standard active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // A disabled primary button turns grey so it reads as unavailable, not as a lighter blue (round 2 LOO3).
        default: "bg-primary text-primary-foreground hover:bg-primary-hover [&:disabled:not([aria-busy=true])]:bg-muted [&:disabled:not([aria-busy=true])]:text-muted-foreground [&:disabled:not([aria-busy=true])]:opacity-100",
        destructive: "bg-destructive text-white hover:bg-destructive/90",
        outline: "border bg-background hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-link underline-offset-4 hover:underline",
      },
      size: {
        // 36px default and 32px compact with a mouse; 44px on touch screens (TOK8, ACC3).
        // Minimum heights, not fixed ones: at large text sizes a long label wraps instead of running off the screen (ACC1).
        default: "min-h-control px-4 py-1.5 has-[>svg]:px-3 pointer-coarse:min-h-touch",
        sm: "min-h-8 gap-inner px-3 py-1 has-[>svg]:px-2.5 pointer-coarse:min-h-touch",
        lg: "min-h-10 px-6 py-2 has-[>svg]:px-4 pointer-coarse:min-h-touch",
        icon: "size-control pointer-coarse:size-touch",
        "icon-sm": "size-8 pointer-coarse:size-touch",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean }) {
  const Comp = asChild ? Slot : "button";
  if (asChild) {
    return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props}>{children}</Comp>;
  }
  // While loading, the button keeps its label and swaps its leading icon for a spinner.
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <>
          <Loader2 className="animate-spin" aria-hidden />
          {size === "icon" || size === "icon-sm"
            ? <span className="sr-only">{props["aria-label"]}</span>
            : React.Children.toArray(children).filter((c) => !(React.isValidElement(c) && typeof c.type !== "string"))}
        </>
      ) : (
        children
      )}
    </Comp>
  );
}

export { Button, buttonVariants };
