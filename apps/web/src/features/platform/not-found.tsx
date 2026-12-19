/**
 * A real "Page not found" (PUB3): an unknown address used to drop you on the Calendar without a
 * word. Now it says so, offers search and links to the main pages.
 */
import { Link, useLocation } from "react-router";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { openShell } from "@/layouts/shell-events";

export function NotFoundPage({ links }: { links?: { to: string; label: string }[] }) {
  const { pathname } = useLocation();
  const main = links ?? [
    { to: "/today", label: "Today" },
    { to: "/", label: "Calendar" },
    { to: "/coverage#open-shifts", label: "Open shifts" },
    { to: "/approvals", label: "Approvals" },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Page not found" description={<>There's nothing at <code className="bg-muted rounded-control px-1 text-sm break-all">{pathname}</code>. The link may be old, or the page moved.</>} />
      <div className="flex flex-wrap gap-stack">
        <Button onClick={() => openShell("palette")}>
          <Search /> Search Roster
        </Button>
        {main.map((l) => (
          <Button key={l.to} variant="outline" asChild>
            <Link to={l.to}>{l.label}</Link>
          </Button>
        ))}
      </div>
    </div>
  );
}
