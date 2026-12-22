/**
 * Sites page: the reference implementation for a list + create screen.
 * Pattern: useQuery with liveKey(entity) so live events refetch it; mutate via api helpers.
 * Owned by workstream: Directories, documents and metrics.
 */
import { ExportButton } from "@/features/export/export-button";
import { useState } from "react";
import { useUrlSelection } from "@/features/admin-tools/use-url-selection";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { NativeSelect } from "@/components/ui/native-select";
import type { DirectoryProvider, DirectoryScribe, Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Fab } from "@/components/ui/page-actions";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage } from "@/features/directory/shared";
import { tzLabel, tzOptions } from "@/lib/timezones";
import { NotInSheetBadge, useSheetFlags } from "@/features/sheets/shared";
import { useCan } from "@/lib/auth";
import { SuggestChangeButton } from "@/features/team/change-request";
import { SiteInfoFields, siteInfoForm, siteInfoPayload } from "@/features/sites/site-info-fields";
import { SiteChecklistCard } from "@/features/client-reports/site-checklist";
import { Peek } from "@/features/ease/peek-card";
import { orgZone } from "@/lib/org-zone";
import { useWords } from "@/lib/words";


export function SitesPage() {
  const w = useWords();
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const notInSheet = useSheetFlags("sites");
  const canEdit = useCan("edit_directory");

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Links from Search and the Data health check open a Site with ?id=.
  useUrlSelection((id) => setEditing(id));
  // No onSuccess refetch needed: the live event from the API invalidates liveKey("site").
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/sites/${id}`), onSuccess: () => toast("Site deleted.") });

  const counts = (siteId: string) => ({
    providers: providers.data?.filter((p) => p.siteIds.includes(siteId)).length ?? 0,
    trained: scribes.data?.filter((s) => s.active && s.siteIds.includes(siteId)).length ?? 0,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={w.Places}
        description={
          canEdit
            ? `Keep each ${w.place}'s address, time zone and contacts up to date. Every ${w.division} shares them.`
            : `Find the ${w.places} where shifts happen. To change one, suggest a change and the ${w.words.roles.senior_chief} gets a task.`
        }
        actions={
          <div className="flex gap-stack">
            <ExportButton dataset="sites" />
            {!canEdit && <SuggestChangeButton target={{ about: "other" }} />}
            {/* F2: adding a site works like every other list, a button top right (a round + on phones). */}
            {canEdit && (
              <Button className="max-md:hidden" onClick={() => setAdding(true)}>
                <Plus /> Add site
              </Button>
            )}
          </div>
        }
      />
      {canEdit && <AddSiteDialog open={adding} onOpenChange={setAdding} />}
      {canEdit && <Fab label="Add site" onClick={() => setAdding(true)} />}
      {/* New site checklist (round two WS6, docs/adr/0030). */}
      <SiteChecklistCard />
      {remove.isError && <p role="alert" className="text-destructive text-sm">That site still has shifts or regular schedules, so it can't be deleted. Move or delete those first.</p>}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {sites.isPending && <Skeleton className="m-4 h-6" />}
          {sites.isError && <QueryError message="Couldn't load sites." onRetry={() => sites.refetch()} />}
          {sites.data?.length === 0 && (
            <EmptyState icon={Building2} title="No sites yet" action={<SetupLink step="sites" />}>Add the first clinic or hospital with Add site. Shifts, providers and site training all hang off a site.</EmptyState>
          )}
          {sites.data?.map((s) =>
            editing === s.id ? (
              <SiteEditor
                key={s.id}
                site={s}
                onDone={() => setEditing(null)}
                deleting={remove.isPending}
                onDelete={async () =>
                  (await confirm({
                    title: `Delete ${s.name}?`,
                    description: "This can't be undone. Sites that still have shifts or regular schedules can't be deleted.",
                    confirmLabel: "Delete site",
                    destructive: true,
                  })) && remove.mutate(s.id, { onSuccess: () => setEditing(null) })
                }
              />
            ) : (
              <div key={s.id} className="flex items-center justify-between gap-group px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-stack font-medium">
                    <Peek kind="site" id={s.id} name={s.name} />
                    {notInSheet.data?.has(s.id) && <NotInSheetBadge />}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {[s.address, tzLabel(s.timezone)].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-group">
                  <div className="text-muted-foreground hidden text-xs tabular-nums md:block">
                    {counts(s.id).providers} {counts(s.id).providers === 1 ? "provider" : "providers"}, {counts(s.id).trained} trained{" "}
                    {counts(s.id).trained === 1 ? "scribe" : "scribes"}
                  </div>
                  {!canEdit && <SuggestChangeButton target={{ about: "site", siteId: s.id, name: s.name }} size="sm" variant="ghost" />}
                  {canEdit && (
                    <Button variant="ghost" size="sm" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s.id)}>
                      <Pencil /> Edit
                    </Button>
                  )}
                </div>
              </div>
            ),
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** F2: name, address and time zone in one step, so a new site doesn't need a second visit to the pencil. */
function AddSiteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // A new Site starts in the company's own zone (docs/adr/0068).
  const blank = { name: "", address: "", timezone: orgZone() };
  const [form, setForm] = useState(blank);
  const toast = useToast();
  const create = useMutation({
    mutationFn: () => post<Site>("/api/sites", { name: form.name.trim(), address: form.address.trim() || undefined, timezone: form.timezone }),
    onSuccess: (s) => {
      toast(`${s.name} added.`);
      setForm(blank);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-label="Add site">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) create.mutate();
        }}
      >
        <DialogHeader>
          <DialogTitle>Add site</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Field label="Site name" hint="Example: North Clinic">
            <Input autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Address" optional>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
          <Field label="Time zone">
            <NativeSelect className="w-full" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
              {tzOptions(form.timezone).map((tz) => (
                <option key={tz} value={tz}>
                  {tzLabel(tz)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {create.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(create.error)}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" disabled={!form.name.trim()} loading={create.isPending}>Add site</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** PPL15: Delete sits in the editor, away from Edit, at the far end from Save. */
function SiteEditor({ site, onDone, onDelete, deleting }: { site: Site; onDone: () => void; onDelete: () => void; deleting: boolean }) {
  const [form, setForm] = useState({ name: site.name, address: site.address ?? "", timezone: site.timezone });
  const [info, setInfo] = useState(siteInfoForm(site));
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => patch<Site>(`/api/sites/${site.id}`, {
        name: form.name.trim(),
        address: form.address.trim() || undefined,
        timezone: form.timezone,
        ...siteInfoPayload(info),
      }),
    onSuccess: () => {
      toast("Site saved.");
      onDone();
    },
  });
  return (
    <form
      className="grid gap-stack px-4 py-3 sm:grid-cols-[1fr_1.5fr_auto_auto]"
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
      <div className="flex gap-inner">
        <Button type="submit" loading={save.isPending}>Save</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      <SiteInfoFields value={info} onChange={setInfo} className="sm:col-span-4" />
      {save.isError && <p className="text-destructive text-xs sm:col-span-4">{errorMessage(save.error)}</p>}
      <div className="flex justify-end border-t pt-3 sm:col-span-4">
        <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" loading={deleting} onClick={onDelete}>
          <Trash2 /> Delete site
        </Button>
      </div>
    </form>
  );
}
