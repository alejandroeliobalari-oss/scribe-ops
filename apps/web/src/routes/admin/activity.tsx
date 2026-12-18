/**
 * Activity: every change anyone made in Roster, and what it did on its own, newest first.
 * UI round 3 DAT12: sign-ins hidden unless you ask for them, Recently deleted on its own tab, and
 * each entry links to the page where its record lives.
 */
import { useState } from "react";
import { Link } from "react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { SearchField } from "@/components/ui/field";
import { ACTIVITY_ENTITIES, ACTIVITY_ENTITY_LABEL, type ActivityEntity, type ActivityPage as ActivityPageData, type ActivityView, type ActorType } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { DeletedCard } from "@/features/admin-tools/deleted-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { TabsContent } from "@/components/ui/tabs";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { LONG_LIST } from "@/lib/long-list";
import { cn } from "@/lib/utils";

const ACTOR_LABEL: Record<ActorType, string> = { admin: "Admin", scribe: "Scribe", system: "Automatic", public: "Public page" };
const ACTOR_VARIANT: Record<ActorType, "secondary" | "info" | "outline" | "warning"> = {
  admin: "secondary",
  scribe: "info",
  system: "outline",
  public: "warning",
};

function dayLabel(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}
function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
/** Where each kind of record lives, so an entry can link to it. */
function recordHref(e: ActivityView): string | null {
  const id = e.entityId ? encodeURIComponent(e.entityId) : null;
  switch (e.entityType) {
    case "shift":
    case "open_shift":
    case "closure":
    case "pattern":
      return "/calendar";
    case "shift_request":
    case "drop_request":
      return "/approvals";
    case "site":
      return "/sites";
    case "provider":
      return "/providers";
    case "scribe":
      return id ? `/scribes/${id}` : "/scribes";
    case "task":
      return "/tasks";
    case "suggestion":
      return "/review";
    case "time_off":
      return "/time-off";
    case "time_card":
      return "/time-cards";
    case "email_template":
      return "/templates";
    case "email":
    case "settings":
      return "/settings";
    case "message":
      return "/messages";
    case "intro_meeting":
      return "/meetings";
    case "sheet_source":
      return "/sheets";
    default:
      return null;
  }
}

const fieldLabel = (f: string) => f.replace(/Id$/, "").replace(/([A-Z])/g, " $1").toLowerCase();

export function ActivityPage() {
  const [tab, setTab] = usePageTab(["changes", "deleted"] as const, "changes");
  return (
    <div className="space-y-6">
      <PageHeader title="Activity" description="Every change made in Roster, who made it and when, plus what Roster did on its own." />
      <PageTabs label="Activity sections" value={tab} onValueChange={setTab} items={[{ value: "changes", label: "Changes" }, { value: "deleted", label: "Recently deleted" }]}>
        <TabsContent value="changes" className="pt-4">
          <ChangesList />
        </TabsContent>
        <TabsContent value="deleted" className="pt-4">
          <DeletedCard />
        </TabsContent>
      </PageTabs>
    </div>
  );
}

function ChangesList() {
  const [showSignIns, setShowSignIns] = useState(false);
  const [entityType, setEntityType] = useState<ActivityEntity | "">("");
  const [actorType, setActorType] = useState<ActorType | "">("");
  const [search, setSearch] = useState("");
  const q = useInfiniteQuery({
    queryKey: liveKey("activity", { entityType, actorType, search }),
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (entityType) p.set("entityType", entityType);
      if (actorType) p.set("actorType", actorType);
      if (search) p.set("q", search);
      if (pageParam) p.set("before", pageParam);
      return get<ActivityPageData>(`/api/activity?${p}`);
    },
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
  // Sign-ins are most of the log and rarely what you're looking for: hidden unless asked for.
  const entries = (q.data?.pages.flatMap((p) => p.entries) ?? []).filter((e) => showSignIns || entityType === "session" || e.entityType !== "session");
  // PRF4: past 200 entries the ones far off screen skip layout and paint.
  const long = entries.length > LONG_LIST;
  const days: [string, ActivityView[]][] = [];
  for (const e of entries) {
    const d = dayLabel(e.at);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(e);
    else days.push([d, [e]]);
  }

  return (
    <div className="space-y-6">
      <form
        className="flex flex-wrap items-end gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="act-type">What</Label>
          <NativeSelect id="act-type" value={entityType} onChange={(e) => setEntityType(e.target.value as ActivityEntity | "")}>
            <option value="">Everything</option>
            {ACTIVITY_ENTITIES.map((k) => (
              <option key={k} value={k}>{ACTIVITY_ENTITY_LABEL[k]}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="act-actor">Who</Label>
          <NativeSelect id="act-actor" value={actorType} onChange={(e) => setActorType(e.target.value as ActorType | "")}>
            <option value="">Anyone</option>
            {(Object.keys(ACTOR_LABEL) as ActorType[]).map((k) => (
              <option key={k} value={k}>{ACTOR_LABEL[k]}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0 flex-1 basis-52 space-y-1">
          <Label htmlFor="act-q">Search</Label>
          {/* FRM17: filters as you type, like every other list. */}
          <SearchField id="act-q" delay={300} value={search} onValueChange={(v) => setSearch(v.trim())} placeholder="A name, provider or action" />
        </div>
        <label htmlFor="act-signins" className="flex min-h-9 items-center gap-stack text-sm">
          <Switch id="act-signins" checked={showSignIns || entityType === "session"} disabled={entityType === "session"} onCheckedChange={setShowSignIns} />
          Show sign-ins
        </label>
      </form>

      {q.isLoading ? (
        <Skeleton className="h-64" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !entries.length ? (
        <EmptyState icon={History} title="Nothing here yet">
          {entityType || actorType || search ? "Nothing matches these filters." : showSignIns ? "Changes show up here as soon as anyone makes one." : "No changes yet besides sign-ins. Turn on Show sign-ins to see those."}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {days.map(([day, list]) => (
            <section key={day} className="space-y-2">
              <h2 className="text-muted-foreground text-title-card font-semibold">{day}</h2>
              <Card className="gap-0 divide-y py-0">
                {list.map((e) => (
                  <div key={e.id} className={cn("flex gap-stack px-4 py-3 text-sm", long && "offscreen-skip [--row-estimate:4.5rem]")}>
                    <time dateTime={e.at} className="text-muted-foreground w-16 shrink-0 tabular-nums">{timeLabel(e.at)}</time>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div>
                        <span className="font-medium">{e.actorName}</span> {e.summary.charAt(0).toLowerCase() + e.summary.slice(1)}
                      </div>
                      {(e.subject || recordHref(e)) && (
                        <div className="text-muted-foreground">
                          {recordHref(e) ? (
                            <Link to={recordHref(e)!} className="text-link underline-offset-4 hover:underline">
                              {e.subject ?? `Open ${ACTIVITY_ENTITY_LABEL[e.entityType].toLowerCase()}`}
                            </Link>
                          ) : (
                            e.subject
                          )}
                        </div>
                      )}
                      {e.fields.length > 0 && (
                        <div className="text-muted-foreground text-xs">Changed: {e.fields.map(fieldLabel).join(", ")}</div>
                      )}
                    </div>
                    <Badge variant={ACTOR_VARIANT[e.actorType]} className="h-fit shrink-0">{ACTOR_LABEL[e.actorType]}</Badge>
                  </div>
                ))}
              </Card>
            </section>
          ))}
          {q.hasNextPage && (
            <Button variant="outline" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
              {q.isFetchingNextPage ? "Loading…" : "Show older"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
