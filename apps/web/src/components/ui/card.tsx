import * as React from "react";
import { cn } from "@/lib/utils";
import { text2, typeBodySm, typeHeadingXs } from "./pro";

/** Cards are flat: a hairline, no shadow (TOK3). */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card" className={cn("bg-card text-card-foreground rounded-[var(--rb-r-lg,10px)] flex flex-col gap-4 border py-5", className)} {...props} />;
}

/**
 * CMP13: one card header. Pass title, description and an action slot, or compose
 * CardTitle / CardDescription / CardAction as children. The action sits top right and drops
 * under the title when the card is narrow.
 */
function CardHeader({
  className,
  title,
  description,
  action,
  level,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  level?: HeadingLevel;
}) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "grid auto-rows-min grid-cols-1 items-start gap-x-4 gap-y-1 px-5 has-data-[slot=card-action]:grid-cols-[1fr_auto]",
        className,
      )}
      {...props}
    >
      {title != null && <CardTitle level={level}>{title}</CardTitle>}
      {description != null && <CardDescription>{description}</CardDescription>}
      {action != null && <CardAction>{action}</CardAction>}
      {children}
    </div>
  );
}

type HeadingLevel = 2 | 3 | 4;
/**
 * ACC8: card titles are real headings, so a screen reader can jump between cards. Level 2 by
 * default (cards sit under the page's h1); pass level={3} for a card inside a section with its own h2.
 */
function CardTitle({ className, level = 2, ...props }: React.ComponentProps<"h2"> & { level?: HeadingLevel }) {
  // Older cards put their own heading inside the title; don't nest a second one around it.
  const H = (hasHeading(props.children) ? "div" : `h${level}`) as "h2";
  return <H data-slot="card-title" className={cn(typeHeadingXs, "col-start-1", className)} {...props} />;
}
function hasHeading(node: React.ReactNode, depth = 0): boolean {
  if (depth > 3) return false;
  return React.Children.toArray(node).some(
    (c) =>
      React.isValidElement<{ children?: React.ReactNode }>(c) &&
      ((typeof c.type === "string" && /^h[1-6]$/.test(c.type)) || hasHeading(c.props.children, depth + 1)),
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-description" className={cn(typeBodySm, text2, "col-start-1 max-w-[70ch]", className)} {...props} />;
}
/** Buttons or a menu in the header's top-right corner. */
function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-action" className={cn("col-start-2 row-span-2 row-start-1 flex items-center gap-2 self-start", className)} {...props} />;
}
function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("px-5", className)} {...props} />;
}
function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={cn("flex items-center gap-2 px-5", className)} {...props} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter };
