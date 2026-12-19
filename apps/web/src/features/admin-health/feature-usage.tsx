/**
 * Feature usage (TRU2, docs/adr/0044): which pages each role opened in the last 30 days, from
 * Roster's own page views (one per person per page per day). Pages nobody opened are flagged, so
 * the menu can be simplified later (EVE1).
 */
import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { MANAGER_ROLES, ROLE_LABELS, type FeatureUsageView, type Role, type UsageArea } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { ADMIN_NAV } from "@/routes/nav";

/** Scribe portal pages, as portal-shell.tsx names them (the first part of the address). */
export const PORTAL_PAGES: { id: string; label: string }[] = [
  { id: "schedule", label: "Schedule" },
  { id: "open-shifts", label: "Pick up" },
  { id: "chat", label: "Chat" },
  { id: "scribes", label: "Scribes" },
  { id: "time-off", label: "Time off" },
  { id: "time-card", label: "Time card" },
  { id: "me", label: "Me" },
  { id: "notifications", label: "My notifications" },
  { id: "library", label: "Documents" },
  { id: "install", label: "Put Roster on your phone" },
];

const SECTIONS: { area: UsageArea; title: string; roles: Role[]; pages: { id: string; label: string }[] }[] = [
  { area: "admin", title: "Manager pages", roles: [...MANAGER_ROLES], pages: ADMIN_NAV.map((i) => ({ id: i.id, label: i.label })) },
  { area: "portal", title: "Scribe portal", roles: ["scribe"], pages: PORTAL_PAGES },
  { area: "client", title: "Client logins", roles: ["client"], pages: [{ id: "dashboard", label: "Client dashboard" }] },
];

export function FeatureUsageSection() {
  const q = useQuery({ queryKey: liveKey("admin_health", "feature-usage"), queryFn: () => get<FeatureUsageView>("/api/admin-health/feature-usage") });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <QueryError message="Couldn't load feature usage." onRetry={() => q.refetch()} />;
  const v = q.data;
  const fromLabel = new Date(`${v.from}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  if (!v.rows.length) {
    return (
      <EmptyState icon={BarChart3} title="No page views yet">
        Roster starts counting which pages people open from today. Check back in a few days.
      </EmptyState>
    );
  }
  return (
    <div className="space-y-6">
      <p className="text-sm">
        Since {fromLabel}: how many people in each role opened each page, out of everyone in that role who used Roster. Counted inside Roster only, once per person per page
        per day. Nothing is sent anywhere else.
      </p>
      {SECTIONS.map((sec) => {
        const cell = (page: string, role: string) => v.rows.find((r) => r.area === sec.area && r.page === page && r.role === role);
        const used = (page: string) => sec.roles.some((r) => cell(page, r));
        const pages = [...sec.pages].sort((a, b) => Number(used(a.id)) - Number(used(b.id)));
        const unused = pages.filter((p) => !used(p.id)).length;
        return (
          <section key={sec.area} className="space-y-2" aria-labelledby={`usage-${sec.area}`}>
            <div className="flex flex-wrap items-baseline gap-stack">
              <h3 id={`usage-${sec.area}`} className="text-title-card font-semibold">
                {sec.title}
              </h3>
              {unused > 0 && <span className="text-muted-foreground text-xs">{unused} not opened in 30 days</span>}
            </div>
            <Card className="max-w-row overflow-x-auto py-0">
              <Table className="text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead>Page</TableHead>
                    {sec.roles.map((r) => (
                      <TableHead key={r} className="text-right">
                        {ROLE_LABELS[r]}
                        <span className="text-muted-foreground block text-xs font-normal">{v.activeByRole[r] ?? 0} active</span>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pages.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="whitespace-normal">
                        {p.label}
                        {!used(p.id) && (
                          <Badge variant="warning" className="ml-2">
                            Not opened in 30 days
                          </Badge>
                        )}
                      </TableCell>
                      {sec.roles.map((r) => {
                        const c = cell(p.id, r);
                        return (
                          <TableCell key={r} className="text-right tabular-nums">
                            {c ? (
                              <span title={`${c.days} day${c.days === 1 ? "" : "s"} with a visit, last on ${c.lastSeen}`}>
                                {c.people} of {v.activeByRole[r] ?? c.people}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">–</span>
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </section>
        );
      })}
    </div>
  );
}
