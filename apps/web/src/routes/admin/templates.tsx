/**
 * Owned by workstream: Email automation and intro meetings.
 * Email Templates: list, create, edit, duplicate, delete; live preview with sample data;
 * placeholder picker. The Compose tab sends a template to Providers and Scribes.
 */
import { useConfirm } from "@/components/confirm";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Mail, Plus, RotateCcw, Send, Trash2 } from "lucide-react";
import {
  DEFAULT_SYSTEM_TEMPLATES,
  PLACEHOLDERS,
  SAMPLE_VALUES,
  SYSTEM_TEMPLATE_PLACEHOLDERS,
  findPlaceholders,
  renderTemplate,
  type EmailTemplate,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { ComposePanel } from "@/components/email/compose";
import { GoogleStatusBanner } from "@/components/email/google-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

export function TemplatesPage() {
  const [tab, setTab] = useState("templates");
  const [composeTemplateId, setComposeTemplateId] = useState<string | null>(null);
  const templates = useQuery({ queryKey: liveKey("email_template"), queryFn: () => get<EmailTemplate[]>("/api/email/templates") });

  return (
    <div className="space-y-4">
      <PageHeader title="Templates" description="Reusable emails. Automatic ones are marked; edit their wording any time." />
      <GoogleStatusBanner />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="templates">
            <Mail /> Templates
          </TabsTrigger>
          <TabsTrigger value="compose">
            <Send /> Compose
          </TabsTrigger>
        </TabsList>
        <TabsContent value="templates">
          <TemplatesEditor
            templates={templates.data}
            loading={templates.isPending}
            onUse={(id) => {
              setComposeTemplateId(id);
              setTab("compose");
            }}
          />
        </TabsContent>
        <TabsContent value="compose">
          <ComposePanel templates={templates.data ?? []} initialTemplateId={composeTemplateId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TemplatesEditor({
  templates,
  loading,
  onUse,
}: {
  templates: EmailTemplate[] | undefined;
  loading: boolean;
  onUse: (id: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => post<EmailTemplate>("/api/email/templates", { name: "New template", subject: "Subject", body: "Hi {{scribe.first_name}},\n\n" }),
    onSuccess: (t) => setSelectedId(t.id),
  });
  const selected = templates?.find((t) => t.id === selectedId) ?? templates?.[0];

  return (
    <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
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
                className={cn(
                  "hover:bg-accent flex w-full flex-col items-start gap-1 px-3 py-2.5 text-left",
                  selected?.id === t.id && "bg-sidebar-accent",
                )}
              >
                <span className="text-sm font-medium">{t.name}</span>
                {t.systemKey ? <Badge variant="secondary">Automatic</Badge> : <span className="text-muted-foreground truncate text-xs">{t.subject}</span>}
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
      {selected ? (
        <TemplateForm key={`${selected.id}:${selected.updatedAt}`} template={selected} onUse={onUse} onDeleted={() => setSelectedId(null)} onDuplicated={setSelectedId} />
      ) : (
        !loading && <p className="text-muted-foreground text-sm">No templates yet.</p>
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
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFocused = useRef<"subject" | "body">("body");
  const dirty = name !== template.name || subject !== template.subject || body !== template.body;
  const confirm = useConfirm();

  const save = useMutation({ mutationFn: () => patch<EmailTemplate>(`/api/email/templates/${template.id}`, { name, subject, body }) });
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

  const insert = (key: string) => {
    const token = `{{${key}}}`;
    const which = lastFocused.current;
    const el = which === "subject" ? subjectRef.current : bodyRef.current;
    const value = which === "subject" ? subject : body;
    const setter = which === "subject" ? setSubject : setBody;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    setter(value.slice(0, start) + token + value.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const subjectPreview = renderTemplate(subject, SAMPLE_VALUES);
  const bodyPreview = renderTemplate(body, SAMPLE_VALUES);
  const unknown = [...new Set([...subjectPreview.unknown, ...bodyPreview.unknown])];
  const allowed = template.systemKey ? SYSTEM_TEMPLATE_PLACEHOLDERS[template.systemKey] : null;
  const unavailable = allowed ? findPlaceholders(`${subject}\n${body}`).filter((k) => !unknown.includes(k) && !(allowed as string[]).includes(k)) : [];
  const isDefault =
    template.systemKey &&
    subject === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].subject &&
    body === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].body &&
    name === DEFAULT_SYSTEM_TEMPLATES[template.systemKey].name;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Edit {template.systemKey && <Badge variant="secondary">Automatic</Badge>}
          </CardTitle>
          {template.systemKey && <p className="text-muted-foreground text-sm">{DEFAULT_SYSTEM_TEMPLATES[template.systemKey].description}</p>}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="tpl-name">Name</Label>
            <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-subject">Subject</Label>
            <Input
              id="tpl-subject"
              ref={subjectRef}
              value={subject}
              onFocus={() => (lastFocused.current = "subject")}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-body">Body</Label>
            <Textarea
              id="tpl-body"
              ref={bodyRef}
              rows={12}
              className="font-mono text-xs"
              value={body}
              onFocus={() => (lastFocused.current = "body")}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="text-muted-foreground text-xs">Insert a placeholder at the cursor</div>
            <div className="flex flex-wrap gap-1.5">
              {PLACEHOLDERS.filter((p) => !allowed || (allowed as string[]).includes(p.key)).map((p) => (
                <Button key={p.key} type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => insert(p.key)} title={`{{${p.key}}}`}>
                  {p.label}
                </Button>
              ))}
            </div>
          </div>
          {unknown.length > 0 && (
            <Alert variant="warning">
              <AlertDescription>Unknown placeholder{unknown.length > 1 ? "s" : ""}: {unknown.map((u) => `{{${u}}}`).join(", ")}. Check the spelling.</AlertDescription>
            </Alert>
          )}
          {unavailable.length > 0 && (
            <Alert variant="warning">
              <AlertDescription>
                This automatic email can't fill {unavailable.map((u) => `{{${u}}}`).join(", ")}; it will be left blank.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending || !name.trim() || !subject.trim() || !body.trim()}>
              {save.isPending ? "Saving…" : "Save"}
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
                  (await confirm({ title: `Delete “${template.name}”?`, confirmLabel: "Delete template", destructive: true })) && remove.mutate()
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

      <Card>
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <p className="text-muted-foreground text-sm">With sample data.</p>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="text-sm">
            <span className="text-muted-foreground">Subject: </span>
            <span className="font-medium">{subjectPreview.text}</span>
          </div>
          <div className="bg-muted/50 rounded-md border p-4 text-sm whitespace-pre-wrap">{bodyPreview.text}</div>
        </CardContent>
      </Card>
    </div>
  );
}
