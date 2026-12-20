/**
 * The people side of a Scribe's profile (workstream 7, docs/adr/0019): payroll id and skill tags,
 * onboarding stage, probation with a review date, requirement dates, and private manager notes.
 * Shown under the Scribe form when the people_tools flag is on.
 */
import { Link } from "react-router";
import { useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import {
  ONBOARDING_STAGES,
  ONBOARDING_STAGE_LABELS,
  REQUIREMENT_STATE_LABELS,
  SUGGESTED_SKILLS,
  type OnboardingStage,
  type RequirementState,
} from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDay } from "@/features/calendar/lib";
import { API_URL, ApiError, api, del, patch } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { patientInfoMessage } from "@/lib/patient-info";
import { post, useAct, useScribePeople } from "@/features/attendance/api";

export const REQ_VARIANT: Record<RequirementState, "success" | "warning" | "destructive" | "outline"> = { ok: "success", expiring: "warning", expired: "destructive", missing: "outline" };
const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });
export const errText = (e: unknown) => patientInfoMessage(e) ?? (e instanceof ApiError ? (e.body as { message?: string } | null)?.message : null) ?? "Couldn't save. Try again.";

export function ScribePeoplePanel({ scribeId }: { scribeId: string }) {
  const on = useFlag("people_tools");
  const q = useScribePeople(on ? scribeId : null);
  if (!on) return null;
  if (q.isPending) return <Skeleton className="h-40" />;
  if (!q.data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          People
          {q.data.risk.level !== "none" && (
            <Badge variant={q.data.risk.level === "high" ? "destructive" : "warning"}>
              <AlertTriangle /> {q.data.risk.level === "high" ? "Retention risk" : "Watch"}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>Only managers see this. {q.data.risk.reasons.join(". ")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <Basics key={`b-${q.data.employeeId}-${q.data.skills.join()}`} scribeId={scribeId} employeeId={q.data.employeeId} skills={q.data.skills} />
        <Onboarding scribeId={scribeId} stage={q.data.onboardingStage} since={q.data.onboardingStageAt} />
        <Probation key={`p-${q.data.onProbation}-${q.data.probationReviewOn}`} scribeId={scribeId} on={q.data.onProbation} reason={q.data.probationReason} reviewOn={q.data.probationReviewOn} />
        <Requirements scribeId={scribeId} rows={q.data.requirements} />
        <Notes scribeId={scribeId} notes={q.data.notes} />
      </CardContent>
    </Card>
  );
}

function Basics({ scribeId, employeeId, skills }: { scribeId: string; employeeId: string | null; skills: string[] }) {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const [emp, setEmp] = useState(employeeId ?? "");
  const [tags, setTags] = useState<string[]>(skills);
  const [draft, setDraft] = useState("");
  const save = useAct((body: unknown) => patch(`/api/people/scribes/${scribeId}`, body), ["scribe"]);
  const saveTags = (next: string[]) => {
    setTags(next);
    save.mutate({ skills: next }, { onError: (e) => toast(errText(e)) });
  };
  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`emp-${scribeId}`}>Payroll employee ID</Label>
        <Input
          id={`emp-${scribeId}`}
          value={emp}
          disabled={!canEdit}
          onChange={(e) => setEmp(e.target.value)}
          onBlur={() => emp !== (employeeId ?? "") && save.mutate({ employeeId: emp || null }, { onSuccess: () => toast("Employee ID saved."), onError: (e) => toast(errText(e)) })}
          className="w-48"
        />
      </div>
      <div className="space-y-1.5">
        <div className="text-sm font-medium">Skills and specialties</div>
        <div className="flex flex-wrap gap-inner">
          {tags.length === 0 && <span className="text-muted-foreground text-sm">No skills yet.</span>}
          {tags.map((t) => (
            <Badge key={t} variant="secondary">
              {t}
              {canEdit && (
                <button type="button" aria-label={`Remove ${t}`} className="hover:text-destructive ml-0.5" onClick={() => saveTags(tags.filter((x) => x !== t))}>
                  ×
                </button>
              )}
            </Badge>
          ))}
        </div>
        {canEdit && (
          <form
            className="flex gap-stack"
            onSubmit={(e) => {
              e.preventDefault();
              const v = draft.trim();
              if (v && !tags.some((t) => t.toLowerCase() === v.toLowerCase())) saveTags([...tags, v]);
              setDraft("");
            }}
          >
            <Input aria-label="Add a skill" placeholder="Add a skill, e.g. ED" value={draft} onChange={(e) => setDraft(e.target.value)} list={`skills-${scribeId}`} className="w-56" />
            <datalist id={`skills-${scribeId}`}>
              {SUGGESTED_SKILLS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <Button type="submit" size="sm" variant="outline">
              Add skill
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}

function Onboarding({ scribeId, stage, since }: { scribeId: string; stage: OnboardingStage | null; since: string | null }) {
  const toast = useToast();
  const move = useAct((s: OnboardingStage | null) => put(`/api/people/scribes/${scribeId}/onboarding`, { stage: s }), ["scribe"]);
  return (
    <section className="space-y-1">
      <Label htmlFor={`stage-${scribeId}`}>Onboarding</Label>
      <div className="flex items-center gap-stack">
        <NativeSelect
          id={`stage-${scribeId}`}
          value={stage ?? ""}
          onChange={(e) => move.mutate((e.target.value || null) as OnboardingStage | null, { onError: (err) => toast(errText(err)) })}
          className="w-56"
        >
          <option value="">Not onboarding</option>
          {ONBOARDING_STAGES.map((s) => (
            <option key={s} value={s}>
              {ONBOARDING_STAGE_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
        {stage && since && <span className="text-muted-foreground text-xs">since {formatDay(since.slice(0, 10))}</span>}
      </div>
    </section>
  );
}

function Probation({ scribeId, on, reason, reviewOn }: { scribeId: string; on: boolean; reason: string | null; reviewOn: string | null }) {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const [why, setWhy] = useState(reason ?? "");
  const [date, setDate] = useState(reviewOn ?? "");
  const save = useAct((body: { onProbation: boolean; reason?: string | null; reviewOn?: string | null }) => put<{ reviewOn: string | null }>(`/api/people/scribes/${scribeId}/probation`, body), ["scribe"]);
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-stack">
        <Switch
          id={`prob-${scribeId}`}
          checked={on}
          disabled={!canEdit}
          onCheckedChange={(v: boolean) =>
            save.mutate(
              { onProbation: v, reason: why || null, reviewOn: date || null },
              { onSuccess: (r) => toast(v ? `On probation until the review on ${r.reviewOn}.` : "Off probation."), onError: (e) => toast(errText(e)) },
            )
          }
        />
        <Label htmlFor={`prob-${scribeId}`}>On probation</Label>
        <span className="text-muted-foreground text-xs">Can't pick up shifts in the portal.</span>
      </div>
      {on && (
        <div className="space-y-2">
          <NoPatientInfo value={why} />
          <div className="flex flex-wrap items-end gap-stack">
            <div className="min-w-56 flex-1 space-y-1">
              <Label htmlFor={`prob-why-${scribeId}`}>Reason</Label>
              <Input id={`prob-why-${scribeId}`} value={why} maxLength={200} disabled={!canEdit} onChange={(e) => setWhy(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`prob-date-${scribeId}`}>Review on</Label>
              <Input id={`prob-date-${scribeId}`} type="date" value={date} disabled={!canEdit} onChange={(e) => setDate(e.target.value)} className="w-40" />
            </div>
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => save.mutate({ onProbation: true, reason: why || null, reviewOn: date || null }, { onSuccess: () => toast("Probation saved."), onError: (e) => toast(errText(e)) })}>
                Save
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Requirements({
  scribeId,
  rows,
}: {
  scribeId: string;
  rows: { typeId: string; name: string; completedOn: string | null; expiresOn: string | null; state: RequirementState; hasDocument?: boolean; pendingSubmissionId?: string | null }[];
}) {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const save = useAct((body: { typeId: string; completedOn: string | null; expiresOn?: string | null }) => put(`/api/people/scribes/${scribeId}/requirements`, body), ["scribe"]);
  return (
    <section className="space-y-2">
      <div className="text-sm font-medium">Credentials</div>
      <p className="text-muted-foreground text-xs">Dates and documents only. Never results or health details.</p>
      <div className="divide-y rounded-control border">
        {rows.map((r) => (
          <div key={r.typeId} className="flex flex-wrap items-center gap-stack px-3 py-2">
            <div className="min-w-32 flex-1 text-sm">{r.name}</div>
            <Badge variant={REQ_VARIANT[r.state]}>{REQUIREMENT_STATE_LABELS[r.state]}</Badge>
            <Label className="sr-only" htmlFor={`rq-${scribeId}-${r.typeId}`}>
              {r.name} done on
            </Label>
            <Input
              id={`rq-${scribeId}-${r.typeId}`}
              type="date"
              defaultValue={r.completedOn ?? ""}
              disabled={!canEdit}
              className="w-38"
              onChange={(e) => save.mutate({ typeId: r.typeId, completedOn: e.target.value || null }, { onError: (err) => toast(errText(err)) })}
            />
            <span className="text-muted-foreground w-28 text-xs tabular-nums">{r.expiresOn ? `expires ${r.expiresOn}` : r.completedOn ? "no expiry" : ""}</span>
            {r.hasDocument && (
              <a className="text-primary text-xs underline-offset-2 hover:underline" href={`${API_URL}/api/credentials/scribes/${scribeId}/${r.typeId}/file?inline=1`} target="_blank" rel="noreferrer">
                Document<span className="sr-only"> for {r.name}</span>
              </a>
            )}
            {r.pendingSubmissionId && (
              <Link to="/approvals" className="text-xs">
                <Badge variant="attention">New one to approve</Badge>
              </Link>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Notes({ scribeId, notes }: { scribeId: string; notes: { id: string; body: string; authorName: string; createdAt: string }[] }) {
  const toast = useToast();
  const me = useMe();
  const [body, setBody] = useState("");
  const add = useAct((text: string) => post(`/api/people/scribes/${scribeId}/notes`, { body: text }), ["scribe"]);
  const remove = useAct((id: string) => del(`/api/people/notes/${id}`), ["scribe"]);
  return (
    <section className="space-y-2">
      <div className="text-sm font-medium">Manager notes</div>
      <p className="text-muted-foreground text-xs">Private 1:1 and coaching notes. Scribes never see them.</p>
      <NoPatientInfo value={body} />
      <Textarea aria-label="New note" value={body} maxLength={2000} rows={3} onChange={(e) => setBody(e.target.value)} placeholder="e.g. Talked about arriving 10 minutes early; follow up in 2 weeks." />
      <Button size="sm" disabled={!body.trim() || add.isPending} onClick={() => add.mutate(body, { onSuccess: () => setBody(""), onError: (e) => toast(errText(e)) })}>
        Add note
      </Button>
      <ul className="space-y-2">
        {notes.map((n) => (
          <li key={n.id} className="bg-muted/40 rounded-control px-3 py-row text-sm">
            <div className="whitespace-pre-wrap">{n.body}</div>
            <div className="text-muted-foreground mt-1 flex items-center justify-between text-xs">
              <span>
                {n.authorName} · {formatDay(n.createdAt.slice(0, 10))}
              </span>
              {(n.authorName === me.name || me.role === "senior_chief" || me.role === "account_manager") && (
                <Button size="icon" variant="ghost" className="size-6" aria-label="Delete note" onClick={() => remove.mutate(n.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
