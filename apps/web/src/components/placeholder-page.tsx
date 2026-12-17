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
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6", className)}>
      <div className="min-w-0">
        <h1 className="text-xl leading-tight font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground mt-1 max-w-prose text-sm">{description}</p>}
        <HelpButton />
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A heading inside a page, below the h1. */
export function SectionHeader({ title, description, actions, id }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 id={id} className="text-base font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground max-w-prose text-sm">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
