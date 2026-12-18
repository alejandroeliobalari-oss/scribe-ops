import { Card, CardDescription, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { HelpButton } from "@/features/help/help-drawer";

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
  return (
    <div className={cn("flex flex-col gap-stack sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-6", className)}>
      {/* The title keeps at least 20rem; when the actions don't fit beside it (large text sizes), they wrap below. */}
      <div className="min-w-0 sm:min-w-[min(100%,20rem)] sm:flex-1">
        <h1 className="text-title-page font-title font-semibold">{title}</h1>
        {description && <p className="mt-1 max-w-reading text-sm">{description}</p>}
        <HelpButton />
      </div>
      {actions && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-stack">{actions}</div>}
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
