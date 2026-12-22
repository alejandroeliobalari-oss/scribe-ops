/**
 * Organization (UI round 3, PPL9): the whole structure on one read-only page. Clients hold
 * divisions and sites; divisions hold providers and scribes; sites hold providers and trained
 * scribes. Every count links into the page that changes it (Clients, Settings > Team for
 * divisions, Sites, Providers and Scribes). Nothing is edited here.
 */
import { useMemo } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronRight, Hospital, Layers, MapPin, Network, Stethoscope, Users } from "lucide-react";
import type { ClientsPage as ClientsPageData, DirectoryProvider, DirectoryScribe, DivisionView, Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { Card, CardContent } from "@/components/ui/card";
import { Stat, StatStrip } from "@/components/ui/stat";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { useDivisions } from "@/features/team/team-settings";
import { useSites } from "@/features/directory/shared";

export function OrganizationPage() {
  // A company with no clients (docs/adr/0070) sees its own divisions and sites only.
  const noClients = !!useMe().noClients;
  const overview = useQuery({ queryKey: liveKey("site", "clients-overview"), queryFn: () => get<ClientsPageData>("/api/clients/overview") });
  const divisions = useDivisions();
  const sites = useSites();
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const canSettings = useCan("settings");

  const counts = useMemo(() => {
    const active = (scribes.data ?? []).filter((s) => s.active);
    return {
      divisionProviders: (id: string) => (providers.data ?? []).filter((p) => p.divisionId === id).length,
      divisionScribes: (id: string) => active.filter((s) => s.divisionIds.includes(id)).length,
      siteProviders: (id: string) => (providers.data ?? []).filter((p) => p.siteIds.includes(id)).length,
      siteScribes: (id: string) => active.filter((s) => s.siteIds.includes(id)).length,
      activeScribes: active.length,
    };
  }, [providers.data, scribes.data]);

  const loading = overview.isPending || divisions.isPending || sites.isPending;
  const error = overview.isError || divisions.isError || sites.isError;
  const data = overview.data;
  const divisionById = new Map((divisions.data ?? []).map((d) => [d.id, d]));
  const siteById = new Map((sites.data ?? []).map((s) => [s.id, s]));
  const divisionLink = canSettings ? "/settings" : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Organization"
        description={`See every ${noClients ? "" : "client, "}division and site, and who works where. Tap a count to open that list.`}
      />
      {loading ? (
        <Skeleton className="h-64" />
      ) : error || !data ? (
        <Card className="py-0">
          <QueryError message="Couldn't load the organization." onRetry={() => (overview.refetch(), divisions.refetch(), sites.refetch())} />
        </Card>
      ) : (
        <>
          <StatStrip>
            {!noClients && <Stat label="Clients" value={data.clients.length} to="/clients" />}
            <Stat label="Divisions" value={divisions.data?.length ?? 0} to={divisionLink} />
            <Stat label="Sites" value={sites.data?.length ?? 0} to="/sites" />
            <Stat label="Providers" value={providers.data?.length ?? "–"} to="/providers" />
            <Stat label="Active scribes" value={scribes.data ? counts.activeScribes : "–"} to="/scribes" />
          </StatStrip>

          {!data.clients.length && !(divisions.data ?? []).length && !(sites.data ?? []).length ? (
            <Card>
              <EmptyState icon={Network} title={noClients ? "No divisions or sites yet" : "No clients, divisions or sites yet"} action={<SetupLink step="structure" />}>
                Add sites on the Sites page and divisions in Settings, Team.{noClients ? "" : " Group them under a client on the Clients page."}
              </EmptyState>
            </Card>
          ) : (
            <ul className="grid gap-group" aria-label="Organization tree">
              {data.clients.map((c) => (
                <Branch
                  key={c.id}
                  icon={Hospital}
                  title={c.name}
                  to={c.internal ? undefined : "/clients"}
                  meta={[`${c.divisions.length} ${c.divisions.length === 1 ? "division" : "divisions"}`, `${c.sites.length} ${c.sites.length === 1 ? "site" : "sites"}`, `${c.scribeCount} ${c.scribeCount === 1 ? "scribe" : "scribes"}`]}
                >
                  <DivisionList ids={c.divisions.map((d) => d.id)} byId={divisionById} counts={counts} to={divisionLink} />
                  <SiteList ids={c.sites.map((s) => s.id)} byId={siteById} counts={counts} />
                </Branch>
              ))}
              {(data.clients.length === 0 || data.unplacedDivisions.length > 0 || data.unplacedSites.length > 0) && (
                <Branch
                  icon={Layers}
                  title={data.clients.length ? "Not in a client yet" : "Everything"}
                  to={data.clients.length ? "/clients" : undefined}
                  meta={[data.clients.length ? "Open to every scribe until placed" : noClients ? "Your own divisions and sites" : "Add a client to wall scribes off by client"]}
                >
                  <DivisionList
                    ids={data.clients.length ? data.unplacedDivisions.map((d) => d.id) : (divisions.data ?? []).map((d) => d.id)}
                    byId={divisionById}
                    counts={counts}
                    to={divisionLink}
                  />
                  <SiteList ids={data.clients.length ? data.unplacedSites.map((s) => s.id) : (sites.data ?? []).map((s) => s.id)} byId={siteById} counts={counts} />
                </Branch>
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

type Counts = {
  divisionProviders: (id: string) => number;
  divisionScribes: (id: string) => number;
  siteProviders: (id: string) => number;
  siteScribes: (id: string) => number;
};

function Branch({
  icon: Icon,
  title,
  to,
  meta,
  children,
}: {
  icon: typeof Hospital;
  title: string;
  to?: string;
  meta: string[];
  children: React.ReactNode;
}) {
  return (
    <li>
      <Card className="py-0">
        <details open className="group/branch">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-stack gap-y-inner px-4 py-3 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="text-muted-foreground size-4 transition-transform group-open/branch:rotate-90" aria-hidden />
            <Icon className="text-brand size-5" aria-hidden />
            <h2 className="text-title-card font-semibold">{title}</h2>
            <span className="text-muted-foreground text-xs">{meta.join(" · ")}</span>
            {to && (
              <Link to={to} className="text-link ml-auto text-sm font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                Open
              </Link>
            )}
          </summary>
          <CardContent className="grid gap-group border-t px-4 pt-3 pb-4 md:grid-cols-2">{children}</CardContent>
        </details>
      </Card>
    </li>
  );
}

function CountLink({ n, one, many, to, icon: Icon }: { n: number; one: string; many: string; to: string; icon: typeof Users }) {
  return (
    <Link to={to} className="text-link inline-flex min-h-6 items-center gap-inner text-xs font-medium tabular-nums hover:underline">
      <Icon className="size-3.5" aria-hidden />
      {n} {n === 1 ? one : many}
    </Link>
  );
}

function DivisionList({ ids, byId, counts, to }: { ids: string[]; byId: Map<string, DivisionView>; counts: Counts; to?: string }) {
  return (
    <section aria-label="Divisions" className="grid content-start gap-inner">
      <h3 className="text-muted-foreground flex items-center gap-inner text-xs font-medium">
        <Layers className="size-3.5" aria-hidden /> Divisions
      </h3>
      {ids.length === 0 ? (
        <p className="text-muted-foreground text-sm">None</p>
      ) : (
        <ul className="divide-y rounded-control border">
          {ids.map((id) => {
            const d = byId.get(id);
            if (!d) return null;
            return (
              <li key={id} className="grid gap-0.5 px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-stack">
                  {to ? (
                    <Link to={to} className="font-medium hover:underline">
                      {d.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{d.name}</span>
                  )}
                  <span className="text-muted-foreground text-xs">{d.chiefs.length ? `Chief: ${d.chiefs.map((c) => c.name).join(", ")}` : "No Chief Scribe yet"}</span>
                </div>
                <div className="flex flex-wrap gap-x-group gap-y-0.5">
                  <CountLink n={counts.divisionProviders(id)} one="provider" many="providers" to={`/providers?division=${id}`} icon={Stethoscope} />
                  <CountLink n={counts.divisionScribes(id)} one="scribe" many="scribes" to={`/scribes?division=${id}`} icon={Users} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SiteList({ ids, byId, counts }: { ids: string[]; byId: Map<string, Site>; counts: Counts }) {
  return (
    <section aria-label="Sites" className="grid content-start gap-inner">
      <h3 className="text-muted-foreground flex items-center gap-inner text-xs font-medium">
        <Building2 className="size-3.5" aria-hidden /> Sites
      </h3>
      {ids.length === 0 ? (
        <p className="text-muted-foreground text-sm">None</p>
      ) : (
        <ul className="divide-y rounded-control border">
          {ids.map((id) => {
            const s = byId.get(id);
            if (!s) return null;
            return (
              <li key={id} className="grid gap-0.5 px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-stack">
                  <Link to={`/sites?id=${id}`} className="font-medium hover:underline">
                    {s.name}
                  </Link>
                  {s.address && (
                    <span className="text-muted-foreground inline-flex items-center gap-inner text-xs">
                      <MapPin className="size-3" aria-hidden />
                      {s.address}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-group gap-y-0.5">
                  <CountLink n={counts.siteProviders(id)} one="provider" many="providers" to={`/providers?site=${id}`} icon={Stethoscope} />
                  <CountLink n={counts.siteScribes(id)} one="trained scribe" many="trained scribes" to={`/scribes?site=${id}`} icon={Users} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
