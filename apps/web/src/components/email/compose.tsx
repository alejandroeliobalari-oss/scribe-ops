/** Compose: pick a template, recipients and (optionally) a Shift, review every email, send. */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Search, TriangleAlert } from "lucide-react";
import type { EmailRecipient, EmailRecipientRef, EmailTemplate, RenderedEmail, SendEmailInput, SendEmailResult } from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

interface ShiftOption {
  id: string;
  providerId: string;
  scribeId: string | null;
  label: string;
}

const refKey = (r: EmailRecipientRef) => `${r.type}:${r.id}`;

export function ComposePanel({ templates, initialTemplateId }: { templates: EmailTemplate[]; initialTemplateId: string | null }) {
  const recipients = useQuery({ queryKey: liveKey("provider", "email-recipients"), queryFn: () => get<EmailRecipient[]>("/api/email/recipients") });
  const shifts = useQuery({ queryKey: liveKey("shift", "email-options"), queryFn: () => get<ShiftOption[]>("/api/email/shift-options") });

  const [templateId, setTemplateId] = useState<string>(initialTemplateId ?? "");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [step, setStep] = useState<"write" | "review" | "done">("write");

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (t) {
      setSubject(t.subject);
      setBody(t.body);
    }
  };
  useEffect(() => {
    if (initialTemplateId && templates.length) applyTemplate(initialTemplateId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTemplateId, templates.length]);

  const input: SendEmailInput = {
    templateId: templateId || null,
    subject,
    body,
    shiftId: shiftId || null,
    recipients: [...selected].map((k) => {
      const [type, id] = k.split(":") as [EmailRecipientRef["type"], string];
      return { type, id };
    }),
  };
  const preview = useMutation({ mutationFn: () => post<RenderedEmail[]>("/api/email/preview", input), onSuccess: () => setStep("review") });
  const send = useMutation({ mutationFn: () => post<SendEmailResult>("/api/email/send", input), onSuccess: () => setStep("done") });

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (recipients.data ?? []).filter((r) => !q || r.name.toLowerCase().includes(q) || (r.email ?? "").toLowerCase().includes(q));
  }, [recipients.data, filter]);

  const toggle = (k: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const shift = shifts.data?.find((s) => s.id === shiftId);
  const addShiftPeople = () => {
    if (!shift) return;
    setSelected((s) => {
      const n = new Set(s);
      n.add(`provider:${shift.providerId}`);
      if (shift.scribeId) n.add(`scribe:${shift.scribeId}`);
      return n;
    });
  };

  const reset = () => {
    setStep("write");
    setSelected(new Set());
    send.reset();
    preview.reset();
  };

  if (step === "done" && send.data) return <SendResults result={send.data} onAgain={reset} />;

  if (step === "review" && preview.data) {
    const missing = preview.data.filter((e) => e.missing.length > 0);
    const noEmail = preview.data.filter((e) => !e.recipient.email);
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <div className="text-sm">
            Review {preview.data.length} email{preview.data.length === 1 ? "" : "s"} before sending.
          </div>
          <div className="flex gap-stack">
            <Button variant="outline" onClick={() => setStep("write")}>
              Back
            </Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending || preview.data.length === noEmail.length}>
              {send.isPending ? "Sending…" : `Send ${preview.data.length - noEmail.length}`}
            </Button>
          </div>
        </div>
        {noEmail.length > 0 && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>No email address on file for {noEmail.map((e) => e.recipient.name).join(", ")}; they'll be skipped.</AlertDescription>
          </Alert>
        )}
        {missing.length > 0 && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>
              Some placeholders have no value and will be blank ({[...new Set(missing.flatMap((e) => e.missing))].map((k) => `{{${k}}}`).join(", ")}). Choose a
              Shift or edit the text.
            </AlertDescription>
          </Alert>
        )}
        {send.isError && <p className="text-destructive text-sm">Sending failed. Try again.</p>}
        <div className="space-y-2">
          {preview.data.map((e) => (
            <Card key={refKey(e.recipient)} className="gap-stack py-3">
              <CardHeader className="px-4">
                <div className="flex flex-wrap items-center gap-stack text-sm">
                  <span className="font-medium">{e.recipient.name}</span>
                  <span className="text-muted-foreground">{e.recipient.email ?? "no email"}</span>
                  <Badge variant="outline">{e.recipient.type === "provider" ? "Provider" : "Scribe"}</Badge>
                </div>
                <div className="text-sm">
                  <span className="text-muted-foreground">Subject: </span>
                  {e.subject}
                </div>
              </CardHeader>
              <CardContent className="px-4">
                <div className="bg-muted/50 rounded-control border p-3 text-sm whitespace-pre-wrap">{e.body}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-group lg:grid-cols-[1fr_20rem]">
      <Card>
        <CardHeader>
          <CardTitle>Write</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-stack sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="compose-template">Template</Label>
              <NativeSelect className="w-full" id="compose-template" value={templateId} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Blank email</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="compose-shift">About a Shift (optional)</Label>
              <NativeSelect className="w-full" id="compose-shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                <option value="">No Shift</option>
                {shifts.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          {shift && (
            <Button variant="link" className="h-auto p-0 text-sm" onClick={addShiftPeople}>
              Add this Shift's Provider{shift.scribeId ? " and Scribe" : ""} as recipients
            </Button>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="compose-subject">Subject</Label>
            <Input id="compose-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="compose-body">Body</Label>
            <Textarea id="compose-body" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
            <p className="text-muted-foreground text-xs">Placeholders like {"{{provider.name}}"} are filled per recipient. Edits here don't change the template.</p>
          </div>
          <div className="flex items-center gap-stack">
            <Button onClick={() => preview.mutate()} disabled={!subject.trim() || !body.trim() || selected.size === 0 || preview.isPending}>
              {preview.isPending ? "Preparing…" : `Review ${selected.size || ""} email${selected.size === 1 ? "" : "s"}`}
            </Button>
            {selected.size === 0 && <span className="text-muted-foreground text-sm">Choose at least one recipient.</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recipients {selected.size > 0 && <Badge className="ml-1">{selected.size}</Badge>}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
            <Input type="search" aria-label="Search people" placeholder="Search people" className="pl-8" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {(["provider", "scribe"] as const).map((type) => {
            const list = visible.filter((r) => r.type === type);
            if (!list.length) return null;
            return (
              <div key={type} className="space-y-1">
                <div className="text-muted-foreground pt-1 text-xs font-medium">{type === "provider" ? "Providers" : "Scribes"}</div>
                <div className="max-h-64 space-y-0.5 overflow-y-auto">
                  {list.map((r) => {
                    const k = refKey(r);
                    return (
                      <label key={k} className="hover:bg-accent flex cursor-pointer items-center gap-stack rounded-control px-1.5 py-1 text-sm">
                        <Checkbox checked={selected.has(k)} onChange={() => toggle(k)} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{r.name}</span>
                          <span className="text-muted-foreground block truncate text-xs">{r.email ?? "no email on file"}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}

function SendResults({ result, onAgain }: { result: SendEmailResult; onAgain: () => void }) {
  const sent = result.results.filter((r) => r.status === "sent").length;
  const manual = result.results.filter((r) => r.composeUrl);
  return (
    <div className="space-y-3">
      {result.mode === "gmail" ? (
        <Alert>
          <CheckCircle2 />
          <AlertDescription>
            Sent {sent} of {result.results.length} from your Gmail.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert variant="setup">
          <TriangleAlert />
          <AlertDescription>Google isn't connected, so each email opens as a Gmail draft. Open each one and press Send.</AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {result.results.map((r) => (
            <div key={refKey(r.recipient)} className="flex items-center justify-between gap-stack px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <div className="font-medium">{r.recipient.name}</div>
                <div className="text-muted-foreground truncate text-xs">{r.error && r.status !== "needs_manual" ? r.error : (r.recipient.email ?? "")}</div>
              </div>
              {r.composeUrl ? (
                <Button size="sm" variant="outline" asChild>
                  <a href={r.composeUrl} target="_blank" rel="noreferrer">
                    <ExternalLink /> Open in Gmail
                  </a>
                </Button>
              ) : (
                <Badge variant={r.status === "sent" ? "success" : r.status === "failed" ? "destructive" : "secondary"}>{r.status}</Badge>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      {manual.length > 0 && <p className="text-muted-foreground text-xs">These drafts also wait in Settings › Email until you mark them done.</p>}
      <Button variant="outline" onClick={onAgain}>
        Write another
      </Button>
    </div>
  );
}
