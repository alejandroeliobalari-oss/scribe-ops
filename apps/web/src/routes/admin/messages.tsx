/**
 * Owned by workstream: Notifications and messaging (docs/adr/0013); redesigned in UI round 3 (W7).
 * Broadcasts (was Messages, CHT7): Notices scribes acknowledge (POR8), emailing a group of scribes
 * (COM5), send-later Announcement reminders (COM9), email delivery problems (COM8, CHT11) and
 * Clinic Contacts (COM6). The address stays /messages so old links and notifications still work.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, Archive, BellRing, Building2, Check, CheckCircle2, ChevronDown, Eye, FileText, Mail, MailWarning, Megaphone, MessagesSquare, Pencil, Plus, RotateCw, Send, Trash2, Users } from "lucide-react";
import {
  deliveryReason,
  type AnnouncementReminder,
  type ClinicContact,
  type ClinicContactInput,
  type DeliveryProblem,
  type NoticeAckList,
  type NoticeView,
  type Segment,
  type SegmentPreview,
  type SegmentSendResult,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { timeAgo } from "@/components/assistant/api";
import { useSites } from "@/features/directory/shared";
import { useDivisions } from "@/features/team/team-settings";
import { ApiError, api, del, get, post } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { CompanyMark } from "@/features/company/company";
import { liveKey } from "@/lib/live";
import { usePortalDocuments } from "@/features/scribe-portal/api";
import { useDraft } from "@/lib/drafts";
import { useMediaQuery } from "@/features/chat/layout";
import { DraftRestore } from "@/components/ui/draft-restore";

const TABS = ["notices", "send", "reminders", "delivery", "contacts"] as const;
type Tab = (typeof TABS)[number];

const errorText = (e: unknown) => {
  if (e instanceof ApiError) {
    const code = (e.body as { error?: string } | null)?.error;
    if (code === "patient_info") return "That looks like it has patient information (a record number, birth date or patient name). Take it out and try again.";
    if (code === "forbidden_segment") return "You can only message scribes in your own divisions.";
    if (code === "empty_segment") return "Nobody is in that group.";
    if (code === "too_many") return "That's more than 40 scribes. Narrow the group, or send a notice instead.";
  }
  return "That didn't work. Check your connection and try again.";
};

export function MessagesPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "notices";
  const delivery = useQuery({ queryKey: liveKey("email", "delivery"), queryFn: () => get<DeliveryProblem[]>("/api/messages/delivery") });
  const problems = (delivery.data ?? []).filter((d) => d.status !== "needs_manual").length;
  return (
    <div className="space-y-6">
      <PageHeader title="Broadcasts" description="Send one thing to many scribes at once, and check that it arrived." />
      <WhichOne />
      <Tabs value={tab} onValueChange={(v) => setParams(v === "notices" ? {} : { tab: v }, { replace: true })}>
        <TabsList aria-label="Broadcasts">
          <TabsTrigger value="notices">Notices</TabsTrigger>
          <TabsTrigger value="send">Email scribes</TabsTrigger>
          <TabsTrigger value="reminders">Reminders</TabsTrigger>
          <TabsTrigger value="delivery">
            Delivery {problems > 0 && <TabsCount>{problems}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="contacts">Clinic contacts</TabsTrigger>
        </TabsList>
        <TabsContent value="notices" className="pt-4">
          <NoticesTab />
        </TabsContent>
        <TabsContent value="send" className="pt-4">
          <SendTab />
        </TabsContent>
        <TabsContent value="reminders" className="pt-4">
          <RemindersTab />
        </TabsContent>
        <TabsContent value="delivery" className="pt-4">
          <DeliveryTab q={delivery} />
        </TabsContent>
        <TabsContent value="contacts" className="pt-4">
          <ContactsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** CHT7: four ways to reach scribes, each in one line, so the right one is easy to pick. */
function WhichOne() {
  const ways = [
    { icon: MessagesSquare, name: "Chat", text: "Talk back and forth. The Announcements channel there is for news from managers.", to: "/chat" },
    { icon: Megaphone, name: "Notices", text: "Something every scribe must read, with a tap to say they have." },
    { icon: Mail, name: "Email scribes", text: "One email to each scribe in a group, from your Gmail." },
    { icon: AlarmClock, name: "Reminders", text: "A nudge to you to post an announcement later." },
  ];
  // Open on wide screens; one line on a phone, tap to see all four.
  const wide = useMediaQuery("(min-width: 40rem)");
  return (
    <details key={String(wide)} open={wide} className="group rounded-card border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-stack px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
        Chat, notice, email or reminder: which one to use
        <ChevronDown className="text-muted-foreground size-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul aria-label="Ways to reach scribes" className="grid gap-stack border-t p-3 sm:grid-cols-2 xl:grid-cols-4">
        {ways.map((w) => (
          <li key={w.name} className="flex items-start gap-stack">
            <w.icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="text-sm">
              {w.to ? (
                <Link to={w.to} className="text-link font-medium underline underline-offset-4">
                  {w.name}
                </Link>
              ) : (
                <span className="font-medium">{w.name}</span>
              )}
              <span className="text-muted-foreground">: {w.text}</span>
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Segment picker, shared by Notices and Email scribes

function nextMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function SegmentPicker({ value, onChange }: { value: Segment; onChange: (s: Segment) => void }) {
  const me = useMe();
  const chief = me.role === "chief_scribe";
  const sites = useSites();
  const divisions = useDivisions();
  const mine = (divisions.data ?? []).filter((d) => !chief || (me.divisionIds ?? []).includes(d.id));
  const kinds: { v: Segment["kind"]; label: string }[] = chief
    ? [{ v: "division", label: "Scribes in my divisions" }]
    : [
        { v: "all", label: "All active scribes" },
        { v: "site", label: "Scribes trained at a site" },
        { v: "division", label: "Scribes working in a division" },
        { v: "departing", label: "Scribes leaving in a month" },
      ];
  const pick = (kind: Segment["kind"]) => {
    if (kind === "all") onChange({ kind });
    if (kind === "site") onChange({ kind, siteIds: sites.data?.[0] ? [sites.data[0].id] : [] });
    if (kind === "division") onChange({ kind, divisionIds: mine.map((d) => d.id).slice(0, chief ? 20 : 1) });
    if (kind === "departing") onChange({ kind, month: nextMonth() });
  };
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Who</legend>
      <NativeSelect value={value.kind} onChange={(e) => pick(e.target.value as Segment["kind"])} aria-label="Group of scribes" className="max-w-72">
        {kinds.map((k) => (
          <NativeSelectOption key={k.v} value={k.v}>
            {k.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {value.kind === "site" && (
        <div className="flex flex-wrap gap-x-group gap-y-inner">
          {(sites.data ?? []).map((s) => (
            <label key={s.id} className="flex items-center gap-stack text-sm">
              <Checkbox checked={value.siteIds.includes(s.id)} onChange={() => onChange({ kind: "site", siteIds: toggle(value.siteIds, s.id) })} />
              {s.name}
            </label>
          ))}
        </div>
      )}
      {value.kind === "division" && (
        <div className="flex flex-wrap gap-x-group gap-y-inner">
          {mine.map((d) => (
            <label key={d.id} className="flex items-center gap-stack text-sm">
              <Checkbox checked={value.divisionIds.includes(d.id)} onChange={() => onChange({ kind: "division", divisionIds: toggle(value.divisionIds, d.id) })} />
              {d.name}
            </label>
          ))}
          {!mine.length && <p className="text-sm">No divisions yet.</p>}
        </div>
      )}
      {value.kind === "departing" && (
        <Input type="month" value={value.month} onChange={(e) => onChange({ kind: "departing", month: e.target.value || nextMonth() })} className="max-w-48" aria-label="Month" />
      )}
    </fieldset>
  );
}

function segmentReady(s: Segment): boolean {
  if (s.kind === "site") return s.siteIds.length > 0;
  if (s.kind === "division") return s.divisionIds.length > 0;
  return true;
}

function useDefaultSegment(): [Segment, (s: Segment) => void] {
  const me = useMe();
  return useState<Segment>(me.role === "chief_scribe" ? { kind: "division", divisionIds: me.divisionIds ?? [] } : { kind: "all" });
}

function SegmentReach({ segment }: { segment: Segment }) {
  const q = useQuery({
    queryKey: ["segment-preview", segment],
    queryFn: () => post<SegmentPreview>("/api/messages/segments/preview", { segment }),
    enabled: segmentReady(segment),
  });
  if (!segmentReady(segment)) return <p className="text-sm">Choose at least one.</p>;
  if (!q.data) return <p className="text-sm">Counting…</p>;
  return (
    <p className="text-sm" aria-live="polite">
      <Users className="mr-1 inline size-3.5" />
      {q.data.count} scribe{q.data.count === 1 ? "" : "s"}
      {q.data.sample.length > 0 && `: ${q.data.sample.join(", ")}${q.data.count > q.data.sample.length ? "…" : ""}`}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Notices (POR8)

function NoticesTab() {
  const q = useQuery({ queryKey: liveKey("notice"), queryFn: () => get<NoticeView[]>("/api/messages/notices") });
  const [creating, setCreating] = useState(false);
  const [acksFor, setAcksFor] = useState<NoticeView | null>(null);
  const active = (q.data ?? []).filter((n) => !n.archivedAt);
  return (
    <section className="space-y-4">
      <SectionHeader
        title="Notices"
        description="Policy or schedule notices shown in the scribe portal. Ask scribes to acknowledge, and see who hasn't."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New notice
          </Button>
        }
      />
      {q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !active.length ? (
        <EmptyState icon={Megaphone} title="No notices yet">
          A notice shows at the top of each scribe's portal until they read it, and goes out as a notification too.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-card border">
          {active.map((n) => (
            <li key={n.id} className="flex flex-col gap-stack p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{n.title}</p>
                <p className="text-muted-foreground text-xs">
                  {n.audience} · {n.createdBy} · {timeAgo(n.createdAt)}
                </p>
              </div>
              {n.requireAck ? (
                <button
                  type="button"
                  onClick={() => setAcksFor(n)}
                  className="hover:bg-accent w-full rounded-control px-2 py-1.5 text-left sm:w-56"
                >
                  <span className="sr-only">{`${n.acknowledged} of ${n.recipients} acknowledged. See who hasn't.`}</span>
                  <Progress
                    aria-label="Acknowledged"
                    value={n.acknowledged}
                    max={n.recipients}
                    tone={n.acknowledged === n.recipients ? "success" : "default"}
                    label={
                      <span className="flex items-center gap-inner">
                        {n.acknowledged === n.recipients && <CheckCircle2 className="text-success size-3.5" aria-hidden />}
                        Acknowledged
                      </span>
                    }
                    showValue
                  />
                </button>
              ) : (
                <Badge variant="secondary">Sent to {n.recipients}</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        {creating && <NewNotice onDone={() => setCreating(false)} />}
      </Dialog>
      <Dialog open={!!acksFor} onOpenChange={(o) => !o && setAcksFor(null)}>
        {acksFor && <AckList notice={acksFor} onClose={() => setAcksFor(null)} />}
      </Dialog>
    </section>
  );
}

function NewNotice({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [segment, setSegment] = useDefaultSegment();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [requireAck, setRequireAck] = useState(true);
  const [documentId, setDocumentId] = useState("");
  // CHT10: look at it as a scribe will, on a phone, before it goes out.
  const [step, setStep] = useState<"write" | "preview">("write");
  const docs = usePortalDocuments();
  const draft = useDraft("notice:new", body);
  const send = useMutation({
    mutationFn: () => post<{ recipients: number }>("/api/messages/notices", { title, body, segment, requireAck, documentId: documentId || null }),
    onSuccess: (r) => {
      draft.clear();
      toast(`Notice sent to ${r.recipients} scribe${r.recipients === 1 ? "" : "s"}.`);
      qc.invalidateQueries({ queryKey: ["notice"] });
      onDone();
    },
  });
  const ready = !!title.trim() && !!body.trim() && segmentReady(segment);
  const doc = docs.data?.find((d) => d.id === documentId);
  if (step === "preview") {
    return (
      <div className="space-y-4">
        <DialogHeader>
          <DialogTitle>Check your notice</DialogTitle>
          <DialogDescription>This is how it shows at the top of each scribe's portal until they {requireAck ? "tap I've read this" : "close it"}.</DialogDescription>
        </DialogHeader>
        <SegmentReach segment={segment} />
        <PhoneFrame>
          <NoticePreview title={title} body={body} requireAck={requireAck} document={doc?.title ?? null} />
        </PhoneFrame>
        {send.isError && <p className="text-destructive text-sm">{errorText(send.error)}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setStep("write")}>
            <Pencil /> Edit
          </Button>
          <Button onClick={() => send.mutate()} loading={send.isPending} disabled={!ready}>
            <Send /> Send notice
          </Button>
        </DialogFooter>
      </div>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) setStep("preview");
      }}
    >
      <DialogHeader>
        <DialogTitle>New notice</DialogTitle>
        <DialogDescription>Shows in the scribe portal and goes out as a notification.</DialogDescription>
      </DialogHeader>
      <NoPatientInfo />
      <SegmentPicker value={segment} onChange={setSegment} />
      <SegmentReach segment={segment} />
      <div className="space-y-1.5">
        <Label htmlFor="notice-title">Title</Label>
        <Input id="notice-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="New badge policy at North Clinic" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="notice-body">Notice</Label>
        {draft.saved && (
          <DraftRestore
            onRestore={() => {
              setBody(draft.saved!);
              draft.dismiss();
            }}
            onDiscard={draft.clear}
          />
        )}
        <Textarea id="notice-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={3000} rows={6} required />
      </div>
      {!!docs.data?.length && (
        <div className="space-y-1.5">
          <Label htmlFor="notice-document">Link a document (optional)</Label>
          <NativeSelect id="notice-document" className="w-full" value={documentId} onChange={(e) => setDocumentId(e.target.value)}>
            <option value="">No document</option>
            {docs.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </NativeSelect>
          <p className="text-muted-foreground text-xs">Scribes see a link to it under the notice. Add documents on the Scribe portal page.</p>
        </div>
      )}
      <label className="flex items-center gap-stack text-sm">
        <Switch checked={requireAck} onCheckedChange={setRequireAck} aria-label="Scribes must acknowledge" />
        Scribes must tap "I've read this"
      </label>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          <Eye /> Preview
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A phone outline, for showing something as a scribe will see it. */
function PhoneFrame({ children }: { children: React.ReactNode }) {
  const me = useMe();
  return (
    <div className="flex justify-center">
      <div className="bg-foreground/90 w-full max-w-[18rem] rounded-[2rem] p-2 shadow-raised" role="figure" aria-label="Preview on a scribe's phone">
        <div className="bg-background overflow-hidden rounded-[1.5rem]">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <CompanyMark company={me.company} className="text-base" />
            <span className="bg-muted h-1.5 w-10 rounded-pill" aria-hidden />
          </div>
          <div className="max-h-96 overflow-y-auto p-3">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** Mirrors the notice card at the top of the scribe portal (features/notifications/portal-notices.tsx). */
function NoticePreview({ title, body, requireAck, document }: { title: string; body: string; requireAck: boolean; document: string | null }) {
  return (
    <section className="border-primary/30 bg-primary/5 rounded-card border p-3">
      <div className="flex items-start gap-stack">
        <Megaphone className="text-link mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-title-card font-semibold">{title}</p>
          <p className="text-sm break-words whitespace-pre-wrap">{body}</p>
          {document && (
            <span className="text-link inline-flex items-center gap-inner text-sm font-medium">
              <FileText className="size-3.5" aria-hidden /> {document}
            </span>
          )}
        </div>
      </div>
      {requireAck && (
        <div className="mt-2 flex justify-end">
          <span className="bg-primary text-primary-foreground inline-flex h-8 items-center gap-inner rounded-control px-3 text-sm font-medium" aria-hidden>
            <Check className="size-4" /> I've read this
          </span>
        </div>
      )}
    </section>
  );
}

function AckList({ notice, onClose }: { notice: NoticeView; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: liveKey("notice", notice.id, "acks"), queryFn: () => get<NoticeAckList>(`/api/messages/notices/${notice.id}/acks`) });
  const remind = useMutation({
    mutationFn: () => post<{ reminded: number }>(`/api/messages/notices/${notice.id}/remind`),
    onSuccess: (r) => toast(`Reminded ${r.reminded} scribe${r.reminded === 1 ? "" : "s"}.`),
  });
  const archive = useMutation({
    mutationFn: () => post(`/api/messages/notices/${notice.id}/archive`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notice"] });
      onClose();
    },
  });
  const pending = q.data?.pending ?? [];
  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>{notice.title}</DialogTitle>
        <DialogDescription>
          {notice.acknowledged} of {notice.recipients} acknowledged · {notice.audience}
        </DialogDescription>
      </DialogHeader>
      <Progress aria-label="Acknowledged" value={notice.acknowledged} max={notice.recipients} tone={notice.acknowledged === notice.recipients ? "success" : "default"} label="Acknowledged" showValue />
      <p className="bg-muted/50 max-h-32 overflow-y-auto rounded-control p-3 text-sm whitespace-pre-wrap">{notice.body}</p>
      <div className="grid gap-group sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-title-card font-semibold">Hasn't acknowledged ({pending.length})</h3>
          <ul className="text-sm">{pending.map((p) => <li key={p.scribeId}>{p.name}</li>)}</ul>
        </div>
        <div>
          <h3 className="mb-1 text-title-card font-semibold">Acknowledged ({q.data?.acknowledged.length ?? 0})</h3>
          <ul className="text-muted-foreground text-sm">
            {(q.data?.acknowledged ?? []).map((p) => (
              <li key={p.scribeId}>
                {p.name} · {timeAgo(p.at)}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <DialogFooter>
        <Button
          variant="outline"
          onClick={async () => {
            if (await confirm({ title: "Archive this notice?", description: "Scribes won't see it in the portal any more.", confirmLabel: "Archive notice" })) archive.mutate();
          }}
        >
          <Archive /> Archive
        </Button>
        <Button onClick={() => remind.mutate()} disabled={!pending.length || remind.isPending}>
          <BellRing /> Remind {pending.length || ""}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Email a group of scribes (COM5)

function SendTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const [segment, setSegment] = useDefaultSegment();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("Hi {{scribe.first_name}},\n\n");
  const preview = useQuery({
    queryKey: ["segment-preview", segment],
    queryFn: () => post<SegmentPreview>("/api/messages/segments/preview", { segment }),
    enabled: segmentReady(segment),
  });
  const send = useMutation({
    mutationFn: () => post<SegmentSendResult>("/api/messages/segments/send", { segment, subject, body }),
    onSuccess: (r) => {
      const parts = [r.sent && `${r.sent} sent`, r.queued && `${r.queued} waiting in Gmail drafts (Google not connected)`, r.failed && `${r.failed} failed`].filter(Boolean);
      toast(parts.join(", ") || "Nothing to send", r.failed ? "error" : "success");
      setSubject("");
      setBody("Hi {{scribe.first_name}},\n\n");
    },
  });
  const count = preview.data?.count ?? 0;
  return (
    <section className="max-w-form space-y-4">
      <SectionHeader title="Email scribes" description="One email to each scribe in a group, from your Gmail, to their personal email. Up to 40 at a time." />
      <NoPatientInfo />
      <SegmentPicker value={segment} onChange={setSegment} />
      <SegmentReach segment={segment} />
      {preview.data && preview.data.noEmail.length > 0 && (
        <p className="text-warning-foreground text-sm">No email on file for {preview.data.noEmail.join(", ")}.</p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="seg-subject">Subject</Label>
        <Input id="seg-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="seg-body">Message</Label>
        <Textarea id="seg-body" value={body} onChange={(e) => setBody(e.target.value)} rows={8} maxLength={5000} />
        <p className="text-muted-foreground text-xs">{"{{scribe.first_name}}"} and {"{{scribe.name}}"} are filled in for each scribe.</p>
      </div>
      {send.isError && <p className="text-destructive text-sm">{errorText(send.error)}</p>}
      <Button
        disabled={send.isPending || !subject.trim() || body.trim().length < 3 || !count || count > 40}
        onClick={async () => {
          if (await confirm({ title: `Email ${count} scribe${count === 1 ? "" : "s"}?`, description: `"${subject}" goes out from your Gmail now.`, confirmLabel: "Send emails" })) send.mutate();
        }}
      >
        <Mail /> Send to {count || "…"} scribe{count === 1 ? "" : "s"}
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Send-later reminders (COM9)

function RemindersTab() {
  const q = useQuery({ queryKey: liveKey("messaging", "reminders"), queryFn: () => get<AnnouncementReminder[]>("/api/messages/reminders") });
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: (id: string) => del(`/api/messages/reminders/${id}`), onSettled: () => qc.invalidateQueries({ queryKey: ["messaging"] }) });
  return (
    <section className="space-y-4">
      <SectionHeader
        title="Announcement reminders"
        description='Set one from the announcement on open shifts ("Remind me later"). At that time you get a notification; tap it and send the announcement in one tap.'
      />
      {!q.data?.length ? (
        <EmptyState icon={AlarmClock} title="No reminders set">
          Handy for posting open shifts at 7 am without being up at 7 am.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-card border">
          {q.data.map((r) => (
            <li key={r.id} className="flex items-center gap-stack p-3">
              <AlarmClock className="text-muted-foreground size-4" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {new Date(r.remindAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </p>
                <p className="text-muted-foreground text-xs">
                  {r.shiftIds.length} open shift{r.shiftIds.length === 1 ? "" : "s"}
                  {r.note ? ` · ${r.note}` : ""}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Cancel reminder" onClick={() => cancel.mutate(r.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Delivery problems (COM8)

function DeliveryTab({ q }: { q: ReturnType<typeof useQuery<DeliveryProblem[]>> }) {
  const STATUS: Record<DeliveryProblem["status"], { label: string; variant: "destructive" | "warning" }> = {
    bounced: { label: "Bounced", variant: "destructive" },
    failed: { label: "Failed", variant: "destructive" },
    needs_manual: { label: "Not sent yet", variant: "warning" },
  };
  const toast = useToast();
  const qc = useQueryClient();
  const retry = useMutation({
    mutationFn: (id: string) => post<{ status: string; error: string | null }>(`/api/email/outbox/${id}/retry`),
    onSuccess: (r) => toast(r.status === "sent" ? "Sent." : `Still not sent: ${deliveryReason({ status: r.status === "needs_manual" ? "needs_manual" : "failed", error: r.error }).reason}.`, r.status === "sent" ? "success" : "error"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["email"] }),
  });
  return (
    <section className="space-y-4">
      <SectionHeader
        title="Emails that didn't arrive"
        description="Bounces (often a typo in a personal email), failed sends, and emails waiting because Google isn't connected. Last 30 days; bounces are checked hourly."
      />
      {q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={MailWarning} title="Every email got through">
          Bounced and failed emails show up here so a wrong address doesn't hide for months.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-card border">
          {q.data.map((p) => {
            // CHT11: why it failed, in plain words, and the one thing that fixes it.
            const why = deliveryReason(p);
            const fixHref = p.person ? (p.person.type === "scribe" ? `/scribes/${p.person.id}` : "/providers") : null;
            return (
              <li key={p.id} className="flex flex-col gap-stack p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-inner text-sm">
                    <Badge variant={STATUS[p.status].variant}>{STATUS[p.status].label}</Badge>
                    <span className="font-medium">{p.toName ?? p.to}</span>
                    {p.toName && <span className="text-muted-foreground break-all">{p.to}</span>}
                  </p>
                  <p className="text-sm">{why.reason}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    {p.subject} · {timeAgo(p.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-inner">
                  {why.fix === "fix_address" && fixHref && (
                    <Button asChild size="sm" variant="outline">
                      <Link to={fixHref}>
                        <Pencil /> Fix address
                      </Link>
                    </Button>
                  )}
                  {why.fix === "connect" && (
                    <Button asChild size="sm" variant="outline">
                      <Link to="/settings?page=email">Connect Google</Link>
                    </Button>
                  )}
                  <Button size="sm" variant={why.fix === "retry" ? "default" : "ghost"} onClick={() => retry.mutate(p.id)} loading={retry.isPending && retry.variables === p.id}>
                    <RotateCw /> Retry
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Clinic Contacts (COM6)

function ContactsTab() {
  const canEdit = useCan("edit_directory");
  const sites = useSites();
  const q = useQuery({ queryKey: liveKey("clinic_contact"), queryFn: () => get<ClinicContact[]>("/api/messages/clinic-contacts") });
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<ClinicContact | "new" | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/messages/clinic-contacts/${id}`), onSettled: () => qc.invalidateQueries({ queryKey: ["clinic_contact"] }) });
  return (
    <section className="space-y-4">
      <SectionHeader
        title="Clinic contacts"
        description="Clinic managers and front desks. Turn on coverage emails and they hear when a shift at their site in the next 7 days changes scribe or has none."
        actions={
          canEdit && (
            <Button onClick={() => setEditing("new")} disabled={!sites.data?.length}>
              <Plus /> Add contact
            </Button>
          )
        }
      />
      {!q.data?.length ? (
        <EmptyState icon={Building2} title="No clinic contacts yet">
          Add the manager for each site so they know who's coming.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-card border">
          {q.data.map((c) => (
            <li key={c.id} className="flex items-center gap-stack p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {c.name}
                  {c.title ? <span className="text-muted-foreground font-normal"> · {c.title}</span> : null}
                </p>
                <p className="text-muted-foreground text-xs">
                  {c.siteName}
                  {c.email ? ` · ${c.email}` : ""}
                  {c.phone ? ` · ${c.phone}` : ""}
                </p>
              </div>
              {c.notifyCoverage && <Badge variant="info">Coverage emails</Badge>}
              {canEdit && (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(c)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${c.name}`}
                    onClick={async () => {
                      if (await confirm({ title: `Remove ${c.name}?`, description: "They stop getting provider notices about who's coming.", confirmLabel: "Remove contact", destructive: true })) remove.mutate(c.id);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && <ContactForm contact={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </section>
  );
}

function ContactForm({ contact, onDone }: { contact: ClinicContact | null; onDone: () => void }) {
  const sites = useSites();
  const qc = useQueryClient();
  const [v, setV] = useState<ClinicContactInput>({
    siteId: contact?.siteId ?? sites.data?.[0]?.id ?? "",
    name: contact?.name ?? "",
    title: contact?.title ?? "Clinic manager",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
    notifyCoverage: contact?.notifyCoverage ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, notifyCoverage: v.notifyCoverage && !!v.email?.trim(), email: v.email?.trim() || null, phone: v.phone?.trim() || null, title: v.title?.trim() || null };
      return contact ? api(`/api/messages/clinic-contacts/${contact.id}`, { method: "PATCH", body: JSON.stringify(body) }) : post("/api/messages/clinic-contacts", body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clinic_contact"] });
      onDone();
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>{contact ? "Edit clinic contact" : "Add clinic contact"}</DialogTitle>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="cc-site">Site</Label>
        <NativeSelect id="cc-site" value={v.siteId} onChange={(e) => setV({ ...v, siteId: e.target.value })}>
          {(sites.data ?? []).map((s) => (
            <NativeSelectOption key={s.id} value={s.id}>
              {s.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-stack sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cc-name">Name</Label>
          <Input id="cc-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required maxLength={120} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cc-title">Role</Label>
          <Input id="cc-title" value={v.title ?? ""} onChange={(e) => setV({ ...v, title: e.target.value })} maxLength={80} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cc-email">Email</Label>
          <Input id="cc-email" type="email" value={v.email ?? ""} onChange={(e) => setV({ ...v, email: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cc-phone">Phone</Label>
          <Input id="cc-phone" type="tel" value={v.phone ?? ""} onChange={(e) => setV({ ...v, phone: e.target.value })} />
        </div>
      </div>
      <label className="flex items-center gap-stack text-sm">
        <Switch checked={v.notifyCoverage && !!v.email?.trim()} onCheckedChange={(x) => setV({ ...v, notifyCoverage: x })} aria-label="Coverage emails" disabled={!v.email?.trim()} />
        Email them when coverage changes in the next 7 days
      </label>
      {save.isError && <p className="text-destructive text-sm">{errorText(save.error)}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || !v.name.trim() || !v.siteId}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

