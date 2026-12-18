/** Duplicate Finder (AI9): Scribes, Providers and Sites that look entered twice, e.g. after an import. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { CopyCheck } from "lucide-react";
import { DUPLICATE_REASON_LABELS, type DuplicatePair, type DuplicateReport } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

const SECTIONS: { key: keyof DuplicateReport; title: string; to: string }[] = [
  { key: "scribes", title: "Scribes", to: "/scribes" },
  { key: "providers", title: "Providers", to: "/providers" },
  { key: "sites", title: "Sites", to: "/sites" },
];

export function Duplicates() {
  // Refetches when a Scribe changes, and each time the tab opens.
  const q = useQuery({ queryKey: liveKey("scribe", "duplicates"), queryFn: () => get<DuplicateReport>("/api/import/duplicates") });
  const total = q.data ? q.data.scribes.length + q.data.providers.length + q.data.sites.length : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Possible duplicates</CardTitle>
        <CardDescription>
          People and places that look entered twice: the same email or phone, the same name written differently, or names one typo apart. Open the directory to fix or
          remove the extra one.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {q.isPending ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <QueryError onRetry={() => q.refetch()} />
        ) : total === 0 ? (
          <EmptyState icon={CopyCheck} title="No duplicates found">Every scribe, provider and site looks unique.</EmptyState>
        ) : (
          SECTIONS.filter((s) => q.data[s.key].length).map((s) => (
            <section key={s.key} className="space-y-2">
              <h3 className="text-title-card font-semibold">
                {s.title} <span className="text-muted-foreground font-normal">({q.data[s.key].length})</span>
              </h3>
              <ul className="divide-y rounded-control border">
                {q.data[s.key].map((p) => <PairRow key={`${p.a.id}-${p.b.id}`} pair={p} to={s.to} />)}
              </ul>
            </section>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function PairRow({ pair, to }: { pair: DuplicatePair; to: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-stack px-3 py-2 text-sm">
      <span>
        <span className="font-medium">{pair.a.name}</span> <span className="text-muted-foreground">and</span> <span className="font-medium">{pair.b.name}</span>
      </span>
      <span className="flex flex-wrap items-center gap-inner">
        {pair.reasons.map((r) => <Badge key={r} variant={r === "similar_name" ? "secondary" : "warning"}>{DUPLICATE_REASON_LABELS[r]}</Badge>)}
        <Link to={to} className="text-primary ml-1 underline-offset-4 hover:underline">Open</Link>
      </span>
    </li>
  );
}
