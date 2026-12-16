/**
 * Provider directory with per-provider Preference Documents.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Paperclip, Plus, Search, Trash2, X } from "lucide-react";
import type { DirectoryProvider, PreferenceDocument, ProviderUpdate } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { DocumentList, DocumentUpload } from "@/features/directory/documents";
import { Field, SiteChecklist, errorMessage, siteNames, useSites } from "@/features/directory/shared";
import { NotInSheetBadge, SheetButton, SheetProvenance, useSheetFlags } from "@/features/sheets/shared";

type Selection = { mode: "new" } | { mode: "edit"; id: string } | null;

export function ProvidersPage() {
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const sites = useSites();
  const notInSheet = useSheetFlags("providers");
  const [q, setQ] = useState("");
  const [siteFilter, setSiteFilter] = useState("");
  const [selection, setSelection] = useState<Selection>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (providers.data ?? []).filter(
      (p) =>
        (!siteFilter || p.siteIds.includes(siteFilter)) &&
        (!needle || [p.name, p.email ?? "", p.specialty ?? ""].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [providers.data, q, siteFilter]);
  const selected = selection?.mode === "edit" ? providers.data?.find((p) => p.id === selection.id) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Providers"
        description="Clinicians your scribes work for, and their Preference Documents."
        actions={
          <div className="flex gap-2">
            <SheetButton />
            <Button onClick={() => setSelection({ mode: "new" })}>
              <Plus /> Add provider
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input placeholder="Search name, email or specialty" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <select
          aria-label="Filter by site"
          className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
        >
          <option value="">All sites</option>
          {sites.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="py-0">
          <CardContent className="px-0">
            {providers.isPending ? (
              <Skeleton className="m-4 h-6" />
            ) : providers.isError ? (
              <p className="text-destructive p-4 text-sm">{errorMessage(providers.error)}</p>
            ) : rows.length === 0 ? (
              <p className="text-muted-foreground p-4 text-sm">{q || siteFilter ? "No providers match." : "No providers yet."}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Sites</TableHead>
                    <TableHead className="text-right">Docs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((p) => (
                    <TableRow
                      key={p.id}
                      data-state={selected?.id === p.id ? "selected" : undefined}
                      className="cursor-pointer"
                      onClick={() => setSelection({ mode: "edit", id: p.id })}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2 font-medium">
                          {p.name}
                          {notInSheet.data?.has(p.id) && <NotInSheetBadge />}
                        </div>
                        <div className="text-muted-foreground text-xs">{p.specialty}</div>
                      </TableCell>
                      <TableCell>{p.email}</TableCell>
                      <TableCell>{p.phone}</TableCell>
                      <TableCell className="max-w-48 truncate">{siteNames(sites.data, p.siteIds)}</TableCell>
                      <TableCell className="text-right">
                        {p.documentCount > 0 && (
                          <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                            <Paperclip className="size-3" />
                            {p.documentCount}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {selection?.mode === "new" && <ProviderForm key="new" onDone={(id) => setSelection(id ? { mode: "edit", id } : null)} />}
        {selected && <ProviderForm key={selected.id} provider={selected} onDone={() => setSelection(null)} />}
        {!selection && (
          <Card className="hidden lg:flex">
            <CardHeader>
              <CardDescription>Select a provider to edit their details and Preference Documents.</CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>
    </div>
  );
}

function ProviderForm({ provider, onDone }: { provider?: DirectoryProvider; onDone: (createdId?: string) => void }) {
  const sites = useSites();
  const [form, setForm] = useState({
    name: provider?.name ?? "",
    email: provider?.email ?? "",
    phone: provider?.phone ?? "",
    specialty: provider?.specialty ?? "",
    siteIds: provider?.siteIds ?? [],
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const docs = useQuery({
    queryKey: liveKey("preference_document", provider?.id),
    queryFn: () => get<PreferenceDocument[]>(`/api/documents/providers/${provider!.id}`),
    enabled: !!provider,
  });

  const save = useMutation({
    mutationFn: async () => {
      const body: ProviderUpdate = {
        name: form.name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        specialty: form.specialty.trim() || null,
        siteIds: form.siteIds,
      };
      if (provider) return patch<DirectoryProvider>(`/api/directory/providers/${provider.id}`, body);
      return post<DirectoryProvider>("/api/directory/providers", {
        ...body,
        email: body.email ?? undefined,
        phone: body.phone ?? undefined,
        specialty: body.specialty ?? undefined,
      });
    },
    onSuccess: (row) => {
      if (!provider) onDone(row.id);
    },
  });
  const remove = useMutation({ mutationFn: () => del(`/api/directory/providers/${provider!.id}`), onSuccess: () => onDone() });

  return (
    <Card className="h-fit">
      <CardHeader className="grid-cols-[1fr_auto]">
        <CardTitle>{provider ? provider.name : "New provider"}</CardTitle>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={() => onDone()}>
          <X />
        </Button>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="p-name">
            <Input id="p-name" required placeholder="Dr. Avery Lin" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Specialty" htmlFor="p-spec">
            <Input id="p-spec" value={form.specialty} onChange={(e) => set("specialty", e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Email (Provider Notices go here)" htmlFor="p-email" className="col-span-2">
              <Input id="p-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
            </Field>
            <Field label="Phone" htmlFor="p-phone">
              <Input id="p-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </Field>
          </div>
          <Field label="Sites">
            <SiteChecklist sites={sites.data ?? []} value={form.siteIds} onChange={(v) => set("siteIds", v)} />
          </Field>
          {(save.isError || remove.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(save.error ?? remove.error)}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={save.isPending}>
              {provider ? "Save changes" : "Add provider"}
            </Button>
            {save.isSuccess && provider && <span className="text-success text-xs">Saved</span>}
            {provider && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive ml-auto"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete ${provider.name} and their documents?`)) remove.mutate();
                }}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </div>
        </form>

        {provider && <SheetProvenance kind="providers" id={provider.id} />}
        {provider && (
          <>
            <Separator className="my-4" />
            <div className="grid gap-3">
              <div>
                <div className="text-sm font-medium">Preference Documents</div>
                <p className="text-muted-foreground text-xs">Scribes with shifts for this provider can view these.</p>
              </div>
              {docs.isPending ? <Skeleton className="h-6" /> : <DocumentList documents={docs.data ?? []} canDelete />}
              <DocumentUpload providerId={provider.id} />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
