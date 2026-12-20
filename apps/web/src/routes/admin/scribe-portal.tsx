/**
 * Scribe portal (round two, workstream 3, docs/adr/0027), the managers' page: the Document
 * centre (POR5), provider tips scribes wrote (POR1, a chief can hide one), the monthly pulse by
 * Division (POR7) and, for senior roles, the exit survey summary (POR8).
 */
import { useMemo, useState } from "react";
import { EyeOff, Eye, ExternalLink, FileText, Lightbulb, Pencil, Pin, Plus, Smile, Trash2, DoorOpen } from "lucide-react";
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_PAGE_MAX,
  EXIT_REASON_LABELS,
  PULSE_LABELS,
  seesAllDivisions,
  type DocumentCategory,
  type PortalDocumentInput,
  type PortalDocumentView,
  type PulseMonthResult,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useCan, useMe } from "@/lib/auth";
import { useDocumentTitle } from "@/lib/use-document-title";
import { adminError, useExitSurveys, useHandoffNotes, usePortalAdminActions, usePortalDocuments, usePulseResults } from "@/features/scribe-portal/api";
import { useWords } from "@/lib/words";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const monthLabel = (period: string) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });

export function ScribePortalPage() {
  const w = useWords();
  useDocumentTitle(`${w.Worker} portal`);
  const me = useMe();
  const senior = seesAllDivisions(me.role);
  const [tab, setTab] = useState("documents");
  return (
    <div className="space-y-4">
      <PageHeader title={`${w.Worker} portal`} description={`Manage what ${w.workers} see in their app: documents, the tips they leave each other about ${w.providers}, and how they're feeling.`} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Scribe portal">
          <TabsTrigger value="documents">
            <FileText /> Documents
          </TabsTrigger>
          <TabsTrigger value="tips">
            <Lightbulb /> Provider tips
          </TabsTrigger>
          <TabsTrigger value="pulse">
            <Smile /> Pulse
          </TabsTrigger>
          {senior && (
            <TabsTrigger value="exit">
              <DoorOpen /> Exit surveys
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="documents">
          <DocumentsTab />
        </TabsContent>
        <TabsContent value="tips">
          <TipsTab />
        </TabsContent>
        <TabsContent value="pulse">
          <PulseTab />
        </TabsContent>
        {senior && (
          <TabsContent value="exit">
            <ExitTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

// ---- Documents ---------------------------------------------------------------

const emptyDoc = { kind: "link" as "link" | "page", title: "", category: "handbook" as DocumentCategory, url: "", body: "", summary: "", pinned: false };

function DocumentDialog({ doc, onClose }: { doc: PortalDocumentView | "new"; onClose: () => void }) {
  const toast = useToast();
  const { addDocument, editDocument } = usePortalAdminActions();
  const [f, setF] = useState(() =>
    doc === "new"
      ? emptyDoc
      : { kind: doc.kind, title: doc.title, category: doc.category, url: doc.url ?? "", body: doc.body ?? "", summary: doc.summary ?? "", pinned: doc.pinned },
  );
  const save = doc === "new" ? addDocument : editDocument;
  const input = (): PortalDocumentInput =>
    f.kind === "link"
      ? { kind: "link", title: f.title.trim(), category: f.category, url: f.url.trim(), summary: f.summary.trim() || null, pinned: f.pinned }
      : { kind: "page", title: f.title.trim(), category: f.category, body: f.body.trim(), summary: f.summary.trim() || null, pinned: f.pinned };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="doc-title" className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle id="doc-title">{doc === "new" ? "Add a document" : "Edit document"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const onSuccess = () => (toast(doc === "new" ? "Document added." : "Document saved."), onClose());
          if (doc === "new") addDocument.mutate(input(), { onSuccess });
          else editDocument.mutate({ id: doc.id, doc: input() }, { onSuccess });
        }}
      >
        <fieldset className="flex flex-wrap gap-inner">
          <legend className="mb-1 text-sm font-medium">Kind</legend>
          <Button type="button" size="sm" variant={f.kind === "link" ? "default" : "outline"} aria-pressed={f.kind === "link"} onClick={() => setF({ ...f, kind: "link" })}>
            <ExternalLink /> Link
          </Button>
          <Button type="button" size="sm" variant={f.kind === "page" ? "default" : "outline"} aria-pressed={f.kind === "page"} onClick={() => setF({ ...f, kind: "page" })}>
            <FileText /> Short page
          </Button>
        </fieldset>
        <div className="grid gap-stack sm:grid-cols-[1fr_12rem]">
          <div className="space-y-1">
            <Label htmlFor="doc-name">Title</Label>
            <Input id="doc-name" maxLength={120} required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Scribe handbook" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="doc-category">Section</Label>
            <NativeSelect id="doc-category" className="w-full" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as DocumentCategory })}>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {DOCUMENT_CATEGORY_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        {f.kind === "link" ? (
          <div className="space-y-1">
            <Label htmlFor="doc-url">Link</Label>
            <Input id="doc-url" type="url" inputMode="url" required maxLength={1000} placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
            <p className="text-muted-foreground text-xs">A Google Doc, Drive file or web page. Scribes need access to it: share it with "anyone with the link" if they don't use your Google account.</p>
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="doc-body">Text</Label>
            <NoPatientInfo value={f.body} />
            <Textarea id="doc-body" rows={10} required maxLength={DOCUMENT_PAGE_MAX} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="doc-summary">One-line summary (optional)</Label>
          <Input id="doc-summary" maxLength={300} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} />
        </div>
        <label className="flex items-center gap-stack text-sm">
          <Checkbox checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> Pin to the top of its section
        </label>
        {save.isError && (
          <Alert variant="destructive">
            <AlertDescription>{adminError(save.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

function DocumentsTab() {
  const canEdit = useCan("edit_directory");
  const q = usePortalDocuments();
  const toast = useToast();
  const confirm = useConfirm();
  const { removeDocument } = usePortalAdminActions();
  const [editing, setEditing] = useState<PortalDocumentView | "new" | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        <p className="text-sm">Scribes find these under Me &gt; Documents. Link one from a notice on the Messages page.</p>
        {canEdit && (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus /> Add a document
          </Button>
        )}
      </div>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data.length ? (
        <Card>
          <EmptyState icon={FileText} title="No documents yet">
            Add the scribe handbook, policies and Workday how-tos as links or short pages.
          </EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="divide-y p-0">
            {q.data.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center gap-stack px-4 py-2.5">
                {d.kind === "link" ? <ExternalLink className="text-muted-foreground size-4" aria-hidden /> : <FileText className="text-muted-foreground size-4" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-inner text-sm font-medium">
                    {d.title}
                    {d.pinned && <Pin className="text-link size-3.5" aria-label="Pinned" />}
                    <Badge variant="secondary">{DOCUMENT_CATEGORY_LABELS[d.category]}</Badge>
                  </div>
                  <p className="text-muted-foreground truncate text-xs">
                    {d.kind === "link" ? d.url : d.summary || `${(d.body ?? "").slice(0, 80)}…`} · updated {day(d.updatedAt)}
                    {d.updatedByName && ` by ${d.updatedByName}`}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex gap-inner">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${d.title}`} onClick={() => setEditing(d)}>
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${d.title}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Remove "${d.title}"?`, description: "Scribes won't see it any more, and notices that link it lose the link.", confirmLabel: "Remove document", destructive: true }))) return;
                        removeDocument.mutate(d.id, { onSuccess: () => toast("Document removed."), onError: (e) => toast(adminError(e)) });
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {editing && <DocumentDialog doc={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---- Provider tips -------------------------------------------------------------

function TipsTab() {
  const toast = useToast();
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const [search, setSearch] = useState("");
  const q = useHandoffNotes("", hiddenOnly);
  const { hideTip } = usePortalAdminActions();
  const rows = useMemo(() => {
    const n = search.trim().toLowerCase();
    return (q.data ?? []).filter((r) => !n || r.providerName.toLowerCase().includes(n) || r.authorName.toLowerCase().includes(n) || r.body.toLowerCase().includes(n));
  }, [q.data, search]);
  return (
    <div className="space-y-3">
      <p className="text-sm">Scribes write these for the next scribe with a provider; they show on the prep card. Hide one that's wrong or unkind.</p>
      <div className="flex flex-wrap items-center gap-stack">
        <Input type="search" aria-label="Search tips" placeholder="Search provider, scribe or text" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-stack text-sm">
          <Checkbox checked={hiddenOnly} onChange={(e) => setHiddenOnly(e.target.checked)} /> Hidden only
        </label>
      </div>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={Lightbulb} title={hiddenOnly ? "No hidden tips" : "No tips yet"}>
            Scribes add tips from their prep card and under Me in the portal.
          </EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="divide-y p-0">
            {rows.map((n) => (
              <div key={n.id} className="flex items-start gap-stack px-4 py-2.5">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-inner text-sm">
                    <span className="font-medium">{n.providerName}</span>
                    <span className="text-muted-foreground">· {n.authorName} · {day(n.updatedAt)}</span>
                    {n.hidden && <Badge variant="warning">Hidden{n.hiddenByName ? ` by ${n.hiddenByName}` : ""}</Badge>}
                  </div>
                  <p className="text-sm break-words whitespace-pre-line">{n.body}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  loading={hideTip.isPending && hideTip.variables?.id === n.id}
                  onClick={() => hideTip.mutate({ id: n.id, hide: !n.hidden }, { onSuccess: () => toast(n.hidden ? "Tip shown again." : "Tip hidden from scribes."), onError: (e) => toast(adminError(e)) })}
                >
                  {n.hidden ? (
                    <>
                      <Eye /> Show
                    </>
                  ) : (
                    <>
                      <EyeOff /> Hide
                    </>
                  )}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ---- Pulse -------------------------------------------------------------------------

function PulseMonth({ m }: { m: PulseMonthResult }) {
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div>
          <h3 className="text-title-card font-semibold">{monthLabel(m.period)}</h3>
          <p className="text-muted-foreground text-xs">“{m.question}”</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-xs">
              <tr>
                <th scope="col" className="py-1 pr-3 text-left font-medium">
                  Group
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  Answers
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  Average (1–5)
                </th>
                <th scope="col" className="py-1 text-left font-medium">
                  Spread
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {m.groups.map((g) => (
                <tr key={g.key ?? "none"}>
                  <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                    {g.name}
                  </th>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{g.responses}</td>
                  <td className="py-1.5 pr-3 text-right font-semibold tabular-nums">{g.average ?? "—"}</td>
                  <td className="py-1.5">
                    {g.counts ? (
                      <span className="flex h-3 w-40 overflow-hidden rounded-control" role="img" aria-label={g.counts.map((c, i) => `${PULSE_LABELS[i + 1]}: ${c}`).join(", ")}>
                        {g.counts.map((c, i) =>
                          c ? <span key={i} style={{ flexGrow: c }} className={["bg-destructive", "bg-status-late-foreground", "bg-status-cancelled-foreground", "bg-success/60", "bg-success"][i]} /> : null,
                        )}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">Hidden until {m.minGroup} answers</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function PulseTab() {
  const q = usePulseResults();
  return (
    <div className="space-y-3">
      <p className="text-sm">
        One anonymous question a month on the scribes' schedule page. Roster keeps only totals per division, never who gave which answer. Set the question in Settings &gt; Scribe portal.
      </p>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data.length ? (
        <Card>
          <EmptyState icon={Smile} title="No answers yet">
            The first question goes out on the 1st of the month.
          </EmptyState>
        </Card>
      ) : (
        q.data.map((m) => <PulseMonth key={m.period} m={m} />)
      )}
    </div>
  );
}

// ---- Exit surveys (senior roles) ------------------------------------------------------

function ExitTab() {
  const q = useExitSurveys(true);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;
  const s = q.data;
  return (
    <div className="space-y-3">
      <p className="text-sm">Three questions scribes answer once their last day is confirmed. The last 12 months.</p>
      <dl className="grid grid-cols-3 gap-stack">
        {(
          [
            ["Answered", s.answered],
            ["Skipped", s.declined],
            ["Would recommend (1–5)", s.averageRecommend ?? "—"],
          ] as const
        ).map(([label, v]) => (
          <Card key={label} className="py-0">
            <CardContent className="px-4 py-3">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{v}</dd>
            </CardContent>
          </Card>
        ))}
      </dl>
      {!s.answered ? (
        <Card>
          <EmptyState icon={DoorOpen} title="No answers yet" />
        </Card>
      ) : (
        <>
          <Card className="py-0">
            <CardContent className="space-y-1.5 px-4 py-3">
              <h3 className="text-title-card font-semibold">Main reasons for leaving</h3>
              <ul className="space-y-1 text-sm">
                {s.reasons.map((r) => (
                  <li key={r.reason} className="flex items-center gap-stack">
                    <span className="bg-primary/70 h-2 rounded-control" style={{ width: `${Math.max(6, (r.count / s.answered) * 160)}px` }} aria-hidden />
                    <span className="flex-1">{EXIT_REASON_LABELS[r.reason]}</span>
                    <span className="tabular-nums">{r.count}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card className="py-0">
            <CardContent className="divide-y p-0">
              {s.rows.map((r) => (
                <div key={r.id} className="space-y-0.5 px-4 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-inner">
                    <span className="font-medium">{r.scribeName}</span>
                    <span className="text-muted-foreground">· last day {day(`${r.lastDayAvailable}T12:00:00Z`)}</span>
                    <Badge variant="secondary">{EXIT_REASON_LABELS[r.reason]}</Badge>
                    <Badge variant="outline">Recommend {r.recommend}/5</Badge>
                  </div>
                  {r.change && <p className="break-words whitespace-pre-line">“{r.change}”</p>}
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
