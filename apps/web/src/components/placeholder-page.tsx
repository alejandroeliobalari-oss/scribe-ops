import { Card, CardDescription, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { useEffect, useRef, useState } from "react";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { HelpButton } from "@/features/help/help-drawer";
import { useClaimSections } from "@/layouts/page-chrome";

/** Stand-in for a route a workstream has not built yet. */
export function PlaceholderPage({ title, owner, children }: { title: string; owner: string; children?: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <PageHeader title={title} />
      <Card>
        <CardHeader>
          <CardTitle>Not built yet</CardTitle>
          <CardDescription>Owned by the “{owner}” workstream.</CardDescription>
        </CardHeader>
        {children && <CardContent>{children}</CardContent>}
      </Card>
    </div>
  );
}

/**
 * The top of every signed-in page: one h1, a one-line description, and the page's main actions.
 * Also sets the window title. On phones the actions drop below the title instead of squeezing it.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  useDocumentTitle(title);
  // Critique R2: links to this page's sibling pages sit under the heading.
  const sections = useClaimSections();
  const header = (
    <div className={cn("flex flex-col gap-stack sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-6", !sections && className)}>
      {/* The title keeps at least 20rem; when the actions don't fit beside it (large text sizes), they wrap below. */}
      <div className="min-w-0 sm:min-w-[min(100%,20rem)] sm:flex-1">
        {/* Critique R1: on phones the top bar already shows this name, so the h1 is for screen readers only there (index.css). */}
        <h1 data-page-title className="text-title-page font-title font-semibold">
          {title}
        </h1>
        {/* On phones "More" and "How this works" share one line, so the page starts higher. */}
        {description ? <Description after={<HelpButton />}>{description}</Description> : <HelpButton />}
      </div>
      {actions && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-stack">{actions}</div>}
    </div>
  );
  if (!sections) return header;
  return (
    <div className={cn("space-y-4", className)}>
      {header}
      <div className="[&>nav]:mb-0">{sections}</div>
    </div>
  );
}

/**
 * PHO15: on phones a page description shows one line with "More", so the page itself starts
 * higher; computers show it whole.
 */
function Description({ children, after }: { children: React.ReactNode; after?: React.ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);
  return (
    <div className="mt-1 max-w-reading">
      <p ref={ref} className={cn("text-sm", !open && "max-sm:line-clamp-1")}>
        {children}
      </p>
      <div className="flex flex-wrap items-center gap-x-4">
        {cut && !open && (
          <button type="button" onClick={() => setOpen(true)} className="text-link inline-flex min-h-8 items-center text-sm font-medium sm:hidden">
            More<span className="sr-only"> about this page</span>
          </button>
        )}
        {after}
      </div>
    </div>
  );
}

/** A heading inside a page, below the h1. */
export function SectionHeader({ title, description, actions, id }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-group gap-y-stack">
      <div className="min-w-0">
        <h2 id={id} className="text-title-section font-semibold">{title}</h2>
        {description && <p className="max-w-reading text-sm">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-stack">{actions}</div>}
    </div>
  );
}
