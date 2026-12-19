/**
 * Owned by workstream: Email automation and intro meetings; redesigned in UI round 3 (W7).
 * Automatic emails (default tab): one row per shift situation, see features/email/automatic-emails.tsx.
 * Templates tab: list with on/off and use (CHT9), create, edit, duplicate, delete. Placeholders
 * show as chips you insert from a list (CHT8), and the preview fills them from a real shift.
 * The Compose tab sends a template to Providers and Scribes.
 */
import { useConfirm } from "@/components/confirm";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import {
  DEFAULT_SYSTEM_TEMPLATES,
  PLACEHOLDERS,
  SAMPLE_VALUES,
  SYSTEM_TEMPLATE_PLACEHOLDERS,
  SYSTEM_TEMPLATE_SWITCH,
  findPlaceholders,
  renderTemplate,
  type EmailTemplate,
  type RenderedEmail,
  type TemplateStats,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { ComposePanel } from "@/components/email/compose";
import { GoogleStatusBanner, useEmailStatus } from "@/components/email/google-status";
import { TemplateField, type TemplateFieldHandle } from "@/components/email/template-field";
import { DraftRestore } from "@/components/ui/draft-restore";
import { NativeSelect } from "@/components/ui/native-select";
import { useToast } from "@/components/toast";
import { useDraft } from "@/lib/drafts";
import { formatRelative } from "@/lib/format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { AutomaticEmails } from "@/features/email/automatic-emails";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export function TemplatesPage() {
  const [tab, setTab] = usePageTab(["automatic", "templates", "compose"] as const, "automatic");
  const [composeTemplateId, setComposeTemplateId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const templates = useQuery({ queryKey: liveKey("email_template"), queryFn: () => get<EmailTemplate[]>("/api/email/templates") });
  const stats = useTemplateStats();

  return (
    <div className="space-y-4">
      <PageHeader title="Automatic emails" description="Choose which emails Roster sends on its own when shifts change, and write the emails you reuse." />
      <GoogleStatusBanner />
      <PageTabs
        label="Email sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "automatic", label: "Automatic" },
          { value: "templates", label: "Templates" },
          { value: "compose", label: "Compose" },
        ]}
      >
        <TabsContent value="automatic">
          <AutomaticEmails
            templates={templates.data}
            stats={stats.data}
            onEdit={(id) => {
              setSelectedId(id);
              setTab("templates");
            }}
          />
        </TabsContent>
        <TabsContent value="templates">
          <TemplatesEditor
            templates={templates.data}
            loading={templates.isPending}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onUse={(id) => {
              setComposeTemplateId(id);
              setTab("compose");
            }}
          />
        </TabsContent>
        <TabsContent value="compose">
          <ComposePanel templates={templates.data ?? []} initialTemplateId={composeTemplateId} />
        </TabsContent>
      </PageTabs>
    </div>
  );
}

const LABELS: Record<string, string> = Object.fromEntries(PLACEHOLDERS.map((p) => [p.key, p.label]));
/** Placeholders a real shift and its people can fill; the rest show sample text in the preview. */
const FROM_SHIFT = new Set(["provider.name", "scribe.name", "scribe.first_name", "shift.date", "shift.time", "site.name", "admin.name", "scribe.lda"]);
const PROVIDER_TEMPLATES = new Set(["provider_notice", "provider_unfilled", "provider_weekly_preview", "provider_coverage_found", "provider_still_open"]);

interface ShiftOption {
  id: string;
  providerId: string;
  scribeId: string | null;
  label: string;
}

function useTemplateStats() {
  return useQuery({ queryKey: liveKey("email", "template-stats"), queryFn: () => get<TemplateStats[]>("/api/email/templates/stats") });
}

/** CHT9: on or off (for automatic emails with a switch), when it last went out, and how many this month. */
function TemplateStatus({ template, stats }: { template: EmailTemplate; stats?: TemplateStats }) {
  const settings = useEmailStatus().data?.settings;
  const sw = template.systemKey ? SYSTEM_TEMPLATE_SWITCH[template.systemKey] : undefined;
  const on = sw && settings ? settings[sw] : null;
  const used = stats?.lastSentAt ? `Last sent ${formatRelative(stats.lastSentAt)} · ${stats.sentThisMonth} this month` : "Not sent yet";
  return (
    <span className="flex flex-wrap items-center gap-inner">
      {template.systemKey &&
        (on === null ? (
          <Badge variant="secondary">Automatic</Badge>
        ) : on ? (
          <Badge variant="success">On</Badge>
        ) : (
          <Badge variant="outline">Off</Badge>
        ))}
      <span className="text-muted-foreground text-xs">{used}</span>
    </span>
  );
}

function TemplatesEditor({
  templates,
  loading,
  selectedId,
  onSelect: setSelectedId,
  onUse,
}: {
  templates: EmailTemplate[] | undefined;
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onUse: (id: string) => void;
}) {
  const stats = useTemplateStats();
  const create = useMutation({
    mutationFn: () => post<EmailTemplate>("/api/email/templates", { name: "New template", subject: "Subject", body: "Hi {{scribe.first_name}},\n\n" }),
    onSuccess: (t) => setSelectedId(t.id),
  });
  const selected = templates?.find((t) => t.id === selectedId) ?? templates?.[0];
  const statsFor = (id: string) => stats.data?.find((x) => x.templateId === id);

  return (
    <div className="grid gap-group md:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="space-y-2">
        <Button variant="outline" className="w-full" onClick={() => create.mutate()} disabled={create.isPending}>
          <Plus /> New template
        </Button>
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {loading && <Skeleton className="m-3 h-6" />}
            {templates?.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedId(t.id)}
                aria-current={selected?.id === t.id ? "true" : undefined}
                data-selected={selected?.id === t.id || undefined}
                className="selectable hover:bg-accent flex w-full flex-col items-start gap-inner px-3 py-2.5 text-left"
              >
                <span className="text-sm font-medium">{t.name}</span>
                {!t.systemKey && <span className="text-muted-foreground w-full truncate text-xs">{t.subject}</span>}
                <TemplateStatus template={t} stats={statsFor(t.id)} />
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
      {selected ? (
        <TemplateForm key={`${selected.id}:${selected.updatedAt}`} template={selected} onUse={onUse} onDeleted={() => setSelectedId(null)} onDuplicated={setSelectedId} />
      ) : (
        !loading && <p className="text-sm">No templates yet.</p>
      )}
    </div>
  );
}

function TemplateForm({
  template,
  onUse,
  onDeleted,
  onDuplicated,
}: {
  template: EmailTemplate;
  onUse: (id: string) => void;
  onDeleted: () => void;
  onDuplicated: (id: string) => void;
}) {
  const [name, setName] = useState(template.name);
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const subjectRef = useRef<TemplateFieldHandle>(null);
  const bodyRef = useRef<TemplateFieldHandle>(null);
  const lastFocused = useRef<"subject" | "body">("body");
  const dirty = name !== template.name || subject !== template.subject || body !== template.body;
  const confirm = useConfirm();
  const toast = useToast();
  // FRM15: unsaved wording survives a reload.
  const draft = useDraft(`template:${template.id}`, dirty ? JSON.stringify({ name, subject, body }) : "");

  const save = useMutation({
    mutationFn: () => patch<EmailTemplate>(`/api/email/templates/${template.id}`, { name, subject, body }),
    onSuccess: () => {
      draft.clear();
      toast("Template saved.");
    },
  });
  const duplicate = useMutation({
    mutationFn: () => post<EmailTemplate>(`/api/email/templates/${template.id}/duplicate`),
    onSuccess: (t) => onDuplicated(t.id),
  });
  const reset = useMutation({ mutationFn: () => post<EmailTemplate>(`/api/email/templates/${template.id}/reset`) });
  const remove = useMutation({ mutationFn: () => del(`/api/email/templates/${template.id}`), onSuccess: onDeleted });

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const insert = (key: string) => (lastFocused.current === "subject" ? subjectRef.current : bodyRef.current)?.insert(key);

  const subjectCheck = renderTemplate(subject, SAMPLE_VALUES);
  const bodyCheck = renderTemplate(body, SAMPLE_VALUES);
  const unknown = [...new Set([...subjectCheck.unknown, ...bodyCheck.unknown])];
  const allowed = template.systemKey ? SYSTEM_TEMPLATE_PLACEHOLDERS[template.systemKey] : null;
  const unavailable = allowed ? findPlaceholders(`${subject}\n${body}`).filter((k) => !unknown.includes(k) && !(allowed as string[]).includes(k)) : [];
  const isDefault =
    template.systemKey &&
    subject === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].subject &&
    body === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].body &&
    name === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].name;

  return (
    <div className="grid gap-group xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-stack">
            Edit {template.systemKey && <Badge variant="secondary">Automatic</Badge>}
          </CardTitle>
          {template.systemKey && <p className="text-sm">{DEFAULT_SYSTEM_TEMPLATES[template.systemKey].description}</p>}
        </CardHeader>
        <CardContent className="space-y-3">
          {draft.saved && (
            <DraftRestore
              onRestore={() => {
                try {
                  const d = JSON.parse(draft.saved!) as { name: string; subject: string; body: string };
                  setName(d.name);
                  setSubject(d.subject);
                  setBody(d.body);
                } catch {
                  /* an old draft in another shape */
                }
                draft.dismiss();
              }}
              onDiscard={draft.clear}
            />
          )}
          <div className="space-y-1.5">
            <Label htmlFor="tpl-name">Name</Label>
            <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label id="tpl-subject-label" onClick={() => subjectRef.current?.focus()}>
              Subject
            </Label>
            <TemplateField
              ref={subjectRef}
              id="tpl-subject"
              aria-labelledby="tpl-subject-label"
              labels={LABELS}
              value={subject}
              onFocus={() => (lastFocused.current = "subject")}
              onChange={setSubject}
            />
          </div>
          <div className="space-y-1.5">
            <Label id="tpl-body-label" onClick={() => bodyRef.current?.focus()}>
              Body
            </Label>
            <TemplateField
              ref={bodyRef}
              id="tpl-body"
              aria-labelledby="tpl-body-label"
              aria-describedby="tpl-insert-hint"
              labels={LABELS}
              multiline
              value={body}
              onFocus={() => (lastFocused.current = "body")}
              onChange={setBody}
            />
          </div>
          <div className="space-y-1.5" role="group" aria-labelledby="tpl-insert-hint">
            <div id="tpl-insert-hint" className="text-muted-foreground text-xs">
              Insert a detail at the cursor. Roster fills it in for each email.
            </div>
            <div className="flex flex-wrap gap-inner">
              {PLACEHOLDERS.filter((p) => !allowed || (allowed as string[]).includes(p.key)).map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-brand/30 bg-brand/5 hover:bg-brand/10 h-7 rounded-pill text-xs"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(p.key)}
                  title={`Example: ${p.sample.split("\n")[0]}`}
                >
                  <Plus /> {p.label}
                </Button>
              ))}
            </div>
          </div>
          {unknown.length > 0 && (
            <Alert variant="warning">
              <AlertDescription>
                Roster doesn't know {unknown.map((u) => `{{${u}}}`).join(", ")}. Check the spelling, or insert a detail from the list.
              </AlertDescription>
            </Alert>
          )}
          {unavailable.length > 0 && (
            <Alert variant="warning">
              <AlertDescription>
                This automatic email can't fill {unavailable.map((u) => LABELS[u] ?? u).join(", ")}; it will be left blank.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-stack pt-1">
            <Button onClick={() => save.mutate()} disabled={!dirty || !name.trim() || !subject.trim() || !body.trim()} loading={save.isPending}>
              Save
            </Button>
            <Button variant="outline" onClick={() => onUse(template.id)} disabled={dirty}>
              <Send /> Use in compose
            </Button>
            <Button variant="outline" onClick={() => duplicate.mutate()} disabled={duplicate.isPending}>
              <Copy /> Duplicate
            </Button>
            {template.systemKey ? (
              <Button variant="ghost" onClick={() => reset.mutate()} disabled={reset.isPending || !!isDefault}>
                <RotateCcw /> Reset to default
              </Button>
            ) : (
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={async () =>
                  (await confirm({ title: `Delete “${template.name}”?`, description: "Nobody can send it again. Emails already sent aren't affected. This can't be undone.", confirmLabel: "Delete template", destructive: true })) && remove.mutate()
                }
                loading={remove.isPending}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </div>
          {save.isError && <p className="text-destructive text-sm">Couldn't save. Try again.</p>}
        </CardContent>
      </Card>

      <TemplatePreview template={template} subject={subject} body={body} />
    </div>
  );
}

/** CHT8: the email as it will read, filled from a real upcoming shift and its people. */
function TemplatePreview({ template, subject, body }: { template: EmailTemplate; subject: string; body: string }) {
  const shifts = useQuery({ queryKey: liveKey("shift", "email-options"), queryFn: () => get<ShiftOption[]>("/api/email/shift-options") });
  const options = shifts.data ?? [];
  const [picked, setPicked] = useState<string>("");
  const shift = options.find((o) => o.id === picked) ?? options.find((o) => o.scribeId) ?? options[0];
  const toProvider = template.systemKey ? PROVIDER_TEMPLATES.has(template.systemKey) : !findPlaceholders(`${subject}\n${body}`).some((k) => k.startsWith("scribe."));
  const recipient = shift ? (toProvider || !shift.scribeId ? { type: "provider" as const, id: shift.providerId } : { type: "scribe" as const, id: shift.scribeId }) : null;
  // Details a shift can't fill (Booking Link, the weekly schedule) show sample text.
  const withSamples = (text: string) =>
    text.replace(/\{\{\s*([a-z_]+(?:\.[a-z_]+)*)\s*\}\}/g, (m, key: string) => (FROM_SHIFT.has(key) ? m : (SAMPLE_VALUES[key as keyof typeof SAMPLE_VALUES] ?? m)));
  const [debounced, setDebounced] = useState({ subject, body });
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced({ subject, body }), 400);
    return () => window.clearTimeout(t);
  }, [subject, body]);
  const real = useQuery({
    queryKey: ["email", "template-preview", shift?.id, recipient?.type, recipient?.id, debounced],
    queryFn: () =>
      post<RenderedEmail[]>("/api/email/preview", {
        subject: withSamples(debounced.subject) || " ",
        body: withSamples(debounced.body) || " ",
        recipients: [recipient],
        shiftId: shift!.id,
      }),
    enabled: !!shift && !!recipient && !!debounced.subject.trim() && !!debounced.body.trim(),
    placeholderData: (prev) => prev,
  });
  const sample = { subject: renderTemplate(subject, SAMPLE_VALUES).text, body: renderTemplate(body, SAMPLE_VALUES).text };
  const shown = real.data?.[0] ?? null;
  const out = shown ? { subject: shown.subject, body: shown.body } : sample;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Preview</CardTitle>
        {options.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor="tpl-preview-shift">Fill in from</Label>
            <NativeSelect id="tpl-preview-shift" className="w-full" value={shift?.id ?? ""} onChange={(e) => setPicked(e.target.value)}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
            {shown && <p className="text-muted-foreground text-xs">To {shown.recipient.name}.</p>}
          </div>
        ) : (
          <p className="text-sm">With sample details: there are no shifts in the next 45 days to fill it from.</p>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="text-sm">
          <span className="text-muted-foreground">Subject: </span>
          <span className="font-medium">{out.subject}</span>
        </div>
        <div className="bg-muted/50 rounded-control border p-4 text-sm whitespace-pre-wrap">{out.body}</div>
        {shown && shown.missing.length > 0 && (
          <p className="text-muted-foreground text-xs">Left blank for this shift: {shown.missing.map((k) => LABELS[k] ?? k).join(", ")}.</p>
        )}
      </CardContent>
    </Card>
  );
}
