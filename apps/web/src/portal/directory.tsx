/**
 * Scribe portal: Scribes (docs/adr/0023, scribe_profiles flag). Active colleagues with their
 * Home Division, trained Sites, languages and work email, so scribes know who covers where.
 * Nothing personal: no phone, personal email, LDA or probation.
 */
import { useMemo, useState } from "react";
import { Mail, Search, Users } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { usePortalDirectory } from "./api";

export function DirectoryPage() {
  const t = useT();
  const list = usePortalDirectory();
  const [q, setQ] = useState("");
  const [site, setSite] = useState("");
  const siteNames = useMemo(() => [...new Set((list.data ?? []).flatMap((r) => r.siteNames))].sort(), [list.data]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data ?? []).filter(
      (r) =>
        (!site || r.siteNames.includes(site)) &&
        (!needle || [r.name, r.divisionName ?? "", ...r.siteNames, ...r.languages].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [list.data, q, site]);

  return (
    <div className="space-y-4">
      <PageHeader title={t("Scribes")} description={t("Who works where. Tap an email to reach a colleague about a swap.")} />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
          <Input type="search" aria-label={t("Search scribes")} placeholder={t("Search name, site or language")} className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {siteNames.length > 1 && (
          <NativeSelect aria-label={t("Site")} className="w-auto" value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">{t("All sites")}</option>
            {siteNames.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : list.isError ? (
        <Card className="py-0">
          <QueryError message={t("Couldn't load scribes. Try again.")} onRetry={() => list.refetch()} />
        </Card>
      ) : rows.length === 0 ? (
        <Card className="py-0">
          <EmptyState icon={Users} title={t("No scribes match")} />
        </Card>
      ) : (
        <ul className="space-y-2" aria-label={t("Scribes")}>
          {rows.map((r) => (
            <li key={r.id}>
              <Card className="py-0">
                <CardContent className="grid gap-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.me && <Badge variant="info">{t("You")}</Badge>}
                    {r.divisionName && <Badge variant="secondary">{r.divisionName}</Badge>}
                    {r.languages.map((l) => (
                      <Badge key={l} variant="outline">
                        {l}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-muted-foreground text-sm">{r.siteNames.length ? t("Trained at: {sites}", { sites: r.siteNames.join(", ") }) : t("No site training yet")}</p>
                  {!r.me && (
                    <a className="text-primary inline-flex w-fit items-center gap-1 text-sm hover:underline" href={`mailto:${r.workEmail}`}>
                      <Mail className="size-3.5" aria-hidden /> {r.workEmail}
                    </a>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
