/** Activity: every change anyone made in Roster, and what it did on its own, newest first. */
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History, Search } from "lucide-react";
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
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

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
const fieldLabel = (f: string) => f.replace(/Id$/, "").replace(/([A-Z])/g, " $1").toLowerCase();

export function ActivityPage() {
  const [entityType, setEntityType] = useState<ActivityEntity | "">("");
  const [actorType, setActorType] = useState<ActorType | "">("");
  const [text, setText] = useState("");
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
  const entries = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const days: [string, ActivityView[]][] = [];
  for (const e of entries) {
    const d = dayLabel(e.at);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(e);
    else days.push([d, [e]]);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Activity" description="Every change made in Roster, who made it and when, plus what Roster did on its own." />
      <DeletedCard />
      <form
        className="flex flex-wrap items-end gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(text.trim());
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
          <div className="flex gap-stack">
            <Input id="act-q" value={text} onChange={(e) => setText(e.target.value)} placeholder="A name, provider or action" />
            <Button type="submit" variant="outline" size="icon" aria-label="Search">
              <Search />
            </Button>
          </div>
        </div>
      </form>

      {q.isLoading ? (
        <Skeleton className="h-64" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !entries.length ? (
        <EmptyState icon={History} title="Nothing here yet">
          {entityType || actorType || search ? "Nothing matches these filters." : "Changes show up here as soon as anyone makes one."}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {days.map(([day, list]) => (
            <section key={day} className="space-y-2">
              <h2 className="text-muted-foreground text-title-card font-semibold">{day}</h2>
              <Card className="gap-0 divide-y py-0">
                {list.map((e) => (
                  <div key={e.id} className="flex gap-stack px-4 py-3 text-sm">
                    <time dateTime={e.at} className="text-muted-foreground w-16 shrink-0 tabular-nums">{timeLabel(e.at)}</time>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div>
                        <span className="font-medium">{e.actorName}</span> {e.summary.charAt(0).toLowerCase() + e.summary.slice(1)}
                      </div>
                      {e.subject && <div className="text-muted-foreground">{e.subject}</div>}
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
