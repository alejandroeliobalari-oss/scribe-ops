import { InfoTip } from "@/components/ui/info-tip";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { HelpButton } from "@/features/help/help-drawer";
import { useClaimSections } from "@/layouts/page-chrome";

/**
 * The top of every signed-in page: one h1 with its help beside it, and the page's main actions.
 * No description: `info` is a tip for help the page can't do without, `detail` is a live fact about
 * the thing on the page (a status, a closing date). Also sets the window title. On phones the actions drop below the title instead of squeezing it.
 */
export function PageHeader({
  title,
  info,
  detail,
  actions,
  className,
}: {
  title: string;
  info?: React.ReactNode;
  detail?: React.ReactNode;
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
        <div className="flex items-center gap-1">
          {/* Critique R1: on phones the top bar already shows this name, so the h1 is for screen readers only there (index.css). */}
          <h1 data-page-title className="text-title-page font-title font-semibold">
            {title}
          </h1>
          {info && <InfoTip>{info}</InfoTip>}
          <HelpButton inPage />
        </div>
        {detail && <div className="mt-1 text-sm break-words">{detail}</div>}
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

/** A heading inside a page, below the h1. */
export function SectionHeader({ title, info, actions, id }: { title: string; info?: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-stack">
      <div className="flex min-w-0 items-center gap-1">
        <h2 id={id} className="text-title-section font-semibold">{title}</h2>
        {info && <InfoTip>{info}</InfoTip>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-stack">{actions}</div>}
    </div>
  );
}
