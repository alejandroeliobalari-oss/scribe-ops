/**
 * Sites page: the reference implementation for a list + create screen.
 * Pattern: useQuery with liveKey(entity) so live events refetch it; mutate via api helpers.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import type { DirectoryProvider, DirectoryScribe, Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage } from "@/features/directory/shared";
import { NotInSheetBadge, useSheetFlags } from "@/features/sheets/shared";

const TIMEZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

export function SitesPage() {
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const notInSheet = useSheetFlags("sites");
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  // No onSuccess refetch needed: the live event from the API invalidates liveKey("site").
  const create = useMutation({ mutationFn: (n: string) => post<Site>("/api/sites", { name: n }), onSuccess: () => setName("") });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/sites/${id}`) });

  const counts = (siteId: string) => ({
    providers: providers.data?.filter((p) => p.siteIds.includes(siteId)).length ?? 0,
    trained: scribes.data?.filter((s) => s.active && s.siteIds.includes(siteId)).length ?? 0,
  });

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
      {remove.isError && <p className="text-destructive text-sm">That site is still used by shifts or patterns, so it can't be deleted.</p>}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {sites.isPending && <Skeleton className="m-4 h-6" />}
          {sites.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">No sites yet.</p>}
          {sites.data?.map((s) =>
            editing === s.id ? (
              <SiteEditor key={s.id} site={s} onDone={() => setEditing(null)} />
            ) : (
              <div key={s.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium">
                    {s.name}
                    {notInSheet.data?.has(s.id) && <NotInSheetBadge />}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {[s.address, s.timezone].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-muted-foreground hidden text-xs sm:block">
                    {counts(s.id).providers} providers · {counts(s.id).trained} trained scribes
                  </div>
                  <div className="flex">
                    <Button variant="ghost" size="icon" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s.id)}>
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => window.confirm(`Delete ${s.name}?`) && remove.mutate(s.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              </div>
            ),
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SiteEditor({ site, onDone }: { site: Site; onDone: () => void }) {
  const [form, setForm] = useState({ name: site.name, address: site.address ?? "", timezone: site.timezone });
  const save = useMutation({
    mutationFn: () => patch<Site>(`/api/sites/${site.id}`, { name: form.name.trim(), address: form.address.trim() || undefined, timezone: form.timezone }),
    onSuccess: onDone,
  });
  return (
    <form
      className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_1.5fr_auto_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Input aria-label="Site name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <Input aria-label="Address" placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      <select
        aria-label="Time zone"
        className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
        value={form.timezone}
        onChange={(e) => setForm({ ...form, timezone: e.target.value })}
      >
        {[...new Set([form.timezone, ...TIMEZONES])].map((tz) => (
          <option key={tz} value={tz}>
            {tz}
          </option>
        ))}
      </select>
      <div className="flex gap-1">
        <Button type="submit" size="sm" disabled={save.isPending}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      {save.isError && <p className="text-destructive text-xs sm:col-span-4">{errorMessage(save.error)}</p>}
    </form>
  );
}
