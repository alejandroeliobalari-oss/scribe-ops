/**
 * Sites page: the reference implementation for a list + create screen.
 * Pattern: useQuery with liveKey(entity) so live events refetch it; mutate via api helpers.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { NativeSelect } from "@/components/ui/native-select";
import type { DirectoryProvider, DirectoryScribe, Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage } from "@/features/directory/shared";
import { tzLabel, tzOptions } from "@/lib/timezones";
import { NotInSheetBadge, useSheetFlags } from "@/features/sheets/shared";
import { useCan } from "@/lib/auth";
import { SuggestChangeButton } from "@/features/team/change-request";
import { useDivisions } from "@/features/team/team-settings";


export function SitesPage() {
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const notInSheet = useSheetFlags("sites");
  const canEdit = useCan("edit_directory");
  const divisions = useDivisions();
  const divisionName = new Map((divisions.data ?? []).map((d) => [d.id, d.name]));
  // Sites grouped by Division (docs/adr/0010), Divisions in name order, then Sites with none.
  const grouped = [
    ...(divisions.data ?? []).map((d) => ({ key: d.id, label: d.name, sites: (sites.data ?? []).filter((s) => s.divisionId === d.id) })),
    { key: "none", label: "Not in a division", sites: (sites.data ?? []).filter((s) => !s.divisionId || !divisionName.has(s.divisionId)) },
  ].filter((g) => g.sites.length);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  // No onSuccess refetch needed: the live event from the API invalidates liveKey("site").
  const toast = useToast();
  const confirm = useConfirm();
  const create = useMutation({
    mutationFn: (n: string) => post<Site>("/api/sites", { name: n }),
    onSuccess: (s) => {
      setName("");
      toast(`${s.name} added. Set its address and time zone with the pencil.`);
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/sites/${id}`), onSuccess: () => toast("Site deleted") });

  const counts = (siteId: string) => ({
    providers: providers.data?.filter((p) => p.siteIds.includes(siteId)).length ?? 0,
    trained: scribes.data?.filter((s) => s.active && s.siteIds.includes(siteId)).length ?? 0,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sites"
        description={
          canEdit
            ? "Clinics and hospitals where shifts happen, by division. Each site's time zone sets its shift times."
            : "The clinics and hospitals in your divisions. To change one, suggest a change and the Senior Chief Scribe gets a task."
        }
        actions={canEdit ? undefined : <SuggestChangeButton target={{ about: "other" }} />}
      />
      {canEdit && <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate(name.trim());
        }}
      >
        <Input aria-label="New site name" placeholder="New site name, e.g. North Clinic" value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 basis-56 sm:max-w-xs" />
        <Button type="submit" disabled={!name.trim()} loading={create.isPending}>
          <Plus /> Add site
        </Button>
      </form>}
      {create.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(create.error)}</p>}
      {remove.isError && <p role="alert" className="text-destructive text-sm">That site still has shifts or weekly patterns, so it can't be deleted. Move or delete those first.</p>}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {sites.isPending && <Skeleton className="m-4 h-6" />}
          {sites.isError && <QueryError message="Couldn't load sites." onRetry={() => sites.refetch()} />}
          {sites.data?.length === 0 && (
            <EmptyState icon={Building2} title="No sites yet">Add the first clinic or hospital above. Shifts, providers and Site Training all hang off a site.</EmptyState>
          )}
          {grouped.map((g) => [
            divisions.data?.length ? (
              <div key={`h-${g.key}`} className="bg-muted/40 text-muted-foreground px-4 py-1.5 text-xs font-medium">{g.label}</div>
            ) : null,
            ...g.sites.map((s) =>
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
                    {[s.address, tzLabel(s.timezone)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-muted-foreground hidden text-xs tabular-nums sm:block">
                    {counts(s.id).providers} {counts(s.id).providers === 1 ? "provider" : "providers"}, {counts(s.id).trained} trained{" "}
                    {counts(s.id).trained === 1 ? "scribe" : "scribes"}
                  </div>
                  {!canEdit && <SuggestChangeButton target={{ about: "site", siteId: s.id, name: s.name }} size="sm" variant="ghost" />}
                  {canEdit && <div className="flex">
                    <Button variant="ghost" size="icon" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s.id)}>
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${s.name}`}
                      onClick={async () =>
                        (await confirm({
                          title: `Delete ${s.name}?`,
                          description: "This can't be undone. Sites that still have shifts or weekly patterns can't be deleted.",
                          confirmLabel: "Delete site",
                          destructive: true,
                        })) && remove.mutate(s.id)
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>}
                </div>
              </div>
            ),
            ),
          ])}
        </CardContent>
      </Card>
    </div>
  );
}

function SiteEditor({ site, onDone }: { site: Site; onDone: () => void }) {
  const [form, setForm] = useState({ name: site.name, address: site.address ?? "", timezone: site.timezone, divisionId: site.divisionId ?? "" });
  const divisions = useDivisions();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => patch<Site>(`/api/sites/${site.id}`, {
        name: form.name.trim(),
        address: form.address.trim() || undefined,
        timezone: form.timezone,
        divisionId: form.divisionId || null,
      }),
    onSuccess: () => {
      toast("Site saved");
      onDone();
    },
  });
  return (
    <form
      className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_1.5fr_auto_auto_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Input aria-label="Site name" autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <Input aria-label="Address" placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      <NativeSelect aria-label="Time zone" className="w-full" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
        {tzOptions(form.timezone).map((tz) => (
          <option key={tz} value={tz}>
            {tzLabel(tz)}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect aria-label="Division" className="w-full" value={form.divisionId} onChange={(e) => setForm({ ...form, divisionId: e.target.value })}>
        <option value="">No division</option>
        {divisions.data?.map((d) => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </NativeSelect>
      <div className="flex gap-1">
        <Button type="submit" loading={save.isPending}>Save</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      {save.isError && <p className="text-destructive text-xs sm:col-span-5">{errorMessage(save.error)}</p>}
    </form>
  );
}
