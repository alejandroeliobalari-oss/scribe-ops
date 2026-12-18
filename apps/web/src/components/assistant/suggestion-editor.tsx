/** Owned by workstream: AI assistant. Edit-then-approve form, one layout per Suggestion kind. */
import { Checkbox } from "@/components/ui/checkbox";
import { useState } from "react";
import type { SuggestionPayload } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** Kinds with nothing to edit (shift_request) never show this form. */
export function isEditable(kind: SuggestionPayload["kind"]): boolean {
  return kind !== "shift_request" && kind !== "reassign_shifts" && kind !== "schedule_change";
}

export function SuggestionEditor({
  id,
  initial,
  pending,
  onCancel,
  onApprove,
}: {
  id: string;
  initial: SuggestionPayload;
  pending: boolean;
  onCancel: () => void;
  onApprove: (payload: SuggestionPayload) => void;
}) {
  const [p, setP] = useState<SuggestionPayload>(initial);
  const f = (name: string) => `${id}-${name}`;

  let fields: React.ReactNode = null;
  switch (p.kind) {
    case "lda_update":
      fields = (
        <>
          <Field label="Last day available" id={f("lda")}>
            <Input
              id={f("lda")}
              type="date"
              value={p.lastDayAvailable ?? ""}
              disabled={p.lastDayAvailable === null}
              onChange={(e) => setP({ ...p, lastDayAvailable: e.target.value || null })}
            />
          </Field>
          <label className="flex items-center gap-stack text-sm">
            <Checkbox
              checked={p.lastDayAvailable === null}
              onChange={(e) => setP({ ...p, lastDayAvailable: e.target.checked ? null : initial.kind === "lda_update" ? initial.lastDayAvailable ?? "" : "" })}
            />
            Not leaving (clear the last day available)
          </label>
        </>
      );
      break;
    case "create_task":
      fields = (
        <>
          <Field label="Title" id={f("title")}>
            <Input id={f("title")} value={p.task.title} onChange={(e) => setP({ ...p, task: { ...p.task, title: e.target.value } })} />
          </Field>
          <NoPatientInfo />
          <Field label="Details" id={f("details")}>
            <Textarea
              id={f("details")}
              value={p.task.details ?? ""}
              onChange={(e) => setP({ ...p, task: { ...p.task, details: e.target.value || undefined } })}
            />
          </Field>
          <Field label="Due" id={f("due")}>
            <Input
              id={f("due")}
              type="date"
              value={p.task.dueDate ?? ""}
              onChange={(e) => setP({ ...p, task: { ...p.task, dueDate: e.target.value || null } })}
            />
          </Field>
        </>
      );
      break;
    case "drop_request":
      fields = (
        <>
          <NoPatientInfo />
          <Field label="Reason" id={f("reason")}>
            <Input id={f("reason")} value={p.reason ?? ""} onChange={(e) => setP({ ...p, reason: e.target.value || undefined })} />
          </Field>
          <label className="flex items-center gap-stack text-sm">
            <Checkbox checked={p.isCallOut} onChange={(e) => setP({ ...p, isCallOut: e.target.checked })} />
            Same-day call-out
          </label>
        </>
      );
      break;
    case "provider_contact_update":
      fields = (
        <>
          <Field label="Email" id={f("email")}>
            <Input id={f("email")} type="email" value={p.email ?? ""} onChange={(e) => setP({ ...p, email: e.target.value || undefined })} />
          </Field>
          <Field label="Phone" id={f("phone")}>
            <Input id={f("phone")} value={p.phone ?? ""} onChange={(e) => setP({ ...p, phone: e.target.value || undefined })} />
          </Field>
        </>
      );
      break;
    case "preference_note":
      fields = (
        <>
          <NoPatientInfo />
          <Field label="Note" id={f("note")}>
            <Textarea id={f("note")} value={p.note} onChange={(e) => setP({ ...p, note: e.target.value })} />
          </Field>
        </>
      );
      break;
    case "new_scribe":
      fields = (
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label="Name" id={f("name")}>
            <Input id={f("name")} value={p.scribe.name} onChange={(e) => setP({ ...p, scribe: { ...p.scribe, name: e.target.value } })} />
          </Field>
          <Field label="Work email" id={f("work")}>
            <Input id={f("work")} type="email" value={p.scribe.workEmail} onChange={(e) => setP({ ...p, scribe: { ...p.scribe, workEmail: e.target.value } })} />
          </Field>
          <Field label="Personal email" id={f("personal")}>
            <Input
              id={f("personal")}
              type="email"
              value={p.scribe.personalEmail ?? ""}
              onChange={(e) => setP({ ...p, scribe: { ...p.scribe, personalEmail: e.target.value || undefined } })}
            />
          </Field>
          <Field label="Start date" id={f("start")}>
            <Input
              id={f("start")}
              type="date"
              value={p.scribe.startDate ?? ""}
              onChange={(e) => setP({ ...p, scribe: { ...p.scribe, startDate: e.target.value || undefined } })}
            />
          </Field>
        </div>
      );
      break;
  }

  return (
    <form
      className="bg-muted/40 space-y-2 rounded-control border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onApprove(p);
      }}
    >
      {fields}
      <div className="flex gap-stack pt-1">
        <Button type="submit" size="sm" disabled={pending}>Approve with edits</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
