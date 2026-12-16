/**
 * Sites page: the reference implementation for a list + create screen.
 * Pattern: useQuery with liveKey(entity) so live events refetch it; mutate via api helpers.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import type { Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export function SitesPage() {
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const [name, setName] = useState("");
  // No onSuccess refetch needed: the live event from the API invalidates liveKey("site").
  const create = useMutation({ mutationFn: (n: string) => post<Site>("/api/sites", { name: n }), onSuccess: () => setName("") });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/sites/${id}`) });

  return (
    <div className="space-y-4">
      <PageHeader title="Sites" description="Clinics and hospitals where shifts happen." />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate(name.trim());
        }}
      >
        <Input placeholder="New site name" value={name} onChange={(e) => setName(e.target.value)} className="max-w-xs" />
        <Button type="submit" disabled={create.isPending}>Add site</Button>
      </form>
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {sites.isPending && <Skeleton className="m-4 h-6" />}
          {sites.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">No sites yet.</p>}
          {sites.data?.map((s) => (
            <div key={s.id} className="flex items-center justify-between px-4 py-2.5">
              <div>
                <div className="font-medium">{s.name}</div>
                <div className="text-muted-foreground text-xs">{s.timezone}</div>
              </div>
              <Button variant="ghost" size="icon" aria-label={`Delete ${s.name}`} onClick={() => remove.mutate(s.id)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
