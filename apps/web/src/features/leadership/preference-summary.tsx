/**
 * Preference sheet summary (CHF5, docs/adr/0048), on a provider's page. Roster's AI turns an
 * uploaded preference document (when file storage is on) or pasted text into 5 short points; the
 * chief edits and approves them, and only then do scribes see them on their Prep Card.
 */
import { useEffect, useState } from "react";
import { Check, Sparkles, Trash2 } from "lucide-react";
import { PREFERENCE_POINT_MAX, type PreferenceDocument } from "@scribe-ops/shared";
import { useTunables } from "@/features/tunables/api";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useConfirm } from "@/components/confirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { leadershipError, useLeadershipActions, usePreferenceSummary } from "./api";

export function PreferenceSummaryPanel({ providerId, documents, canEdit }: { providerId: string; documents: PreferenceDocument[]; canEdit: boolean }) {
  const q = usePreferenceSummary(providerId);
  const maxPoints = useTunables()["lead.preferencePoints"];
  const { summarize, editSummary, removeSummary } = useLeadershipActions();
  const confirm = useConfirm();
  const [source, setSource] = useState<string>("");
  const [text, setText] = useState("");
  const [points, setPoints] = useState<string[]>([]);
  const s = q.data;
  useEffect(() => setPoints(s?.points ?? []), [s?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setSource(documents[0]?.id ?? "text"), [documents]);
  const busy = summarize.isPending || editSummary.isPending;
  const error = leadershipError(summarize.error ?? editSummary.error);
  const make = () => summarize.mutate(source === "text" ? { providerId, text } : { providerId, documentId: source });
  const filled = points.map((p) => p.trim()).filter(Boolean);

  return (
    <section className="grid gap-stack" aria-labelledby={`pref-summary-${providerId}`}>
      <div>
        <h3 id={`pref-summary-${providerId}`} className="flex items-center gap-inner text-sm font-medium">
          Preference sheet in {maxPoints} points
          {s && <Badge variant={s.status === "approved" ? "success" : "outline"}>{s.status === "approved" ? "Scribes see this" : "Draft, not shown yet"}</Badge>}
        </h3>
        <p className="text-muted-foreground text-xs">Shown on the scribe's Prep Card once a chief approves it. Never include patient information.</p>
      </div>
      {q.isPending ? (
        <Skeleton className="h-16" />
      ) : s && canEdit ? (
        <div className="grid gap-inner">
          {points.map((p, i) => (
            <Input key={i} aria-label={`Point ${i + 1}`} value={p} maxLength={PREFERENCE_POINT_MAX} onChange={(e) => setPoints(points.map((x, j) => (j === i ? e.target.value : x)))} />
          ))}
          {points.length < maxPoints && (
            <Button type="button" size="sm" variant="ghost" className="justify-self-start" onClick={() => setPoints([...points, ""])}>
              Add a point
            </Button>
          )}
          <NoPatientInfo value={points.join("\n")} />
          <p className="text-muted-foreground text-xs">
            {s.byAi ? (
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3" aria-hidden /> Made by AI from {s.fileName ?? "pasted text"}.
              </span>
            ) : (
              `From the first lines of ${s.fileName ?? "the pasted text"} (the AI wasn't available).`
            )}
            {s.approvedBy && s.approvedAt && ` Approved by ${s.approvedBy} on ${formatDate(s.approvedAt.slice(0, 10))}.`}
          </p>
          <div className="flex flex-wrap gap-inner">
            <Button type="button" size="sm" disabled={!filled.length} loading={editSummary.isPending && editSummary.variables?.approve} onClick={() => editSummary.mutate({ providerId, points: filled, approve: true })}>
              <Check /> {s.status === "approved" ? "Save and keep showing" : "Approve for scribes"}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!filled.length} loading={editSummary.isPending && !editSummary.variables?.approve} onClick={() => editSummary.mutate({ providerId, points: filled, approve: false })}>
              Save as draft
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={async () => {
                if (await confirm({ title: "Remove the summary?", description: "Scribes stop seeing it on their Prep Card.", confirmLabel: "Remove", destructive: true })) removeSummary.mutate(providerId);
              }}
            >
              <Trash2 /> Remove
            </Button>
          </div>
        </div>
      ) : s ? (
        <ul className="list-disc pl-5 text-sm">
          {s.points.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      ) : !canEdit ? (
        <p className="text-muted-foreground text-sm">No summary yet.</p>
      ) : null}
      {canEdit && (
        <details className="group" open={!s}>
          <summary className="text-link cursor-pointer text-sm">{s ? "Make a new summary" : "Make a summary"}</summary>
          <div className="mt-2 grid gap-inner">
            <Field label="From">
              <NativeSelect value={source} onChange={(e) => setSource(e.target.value)}>
                {documents.map((d) => (
                  <NativeSelectOption key={d.id} value={d.id}>
                    {d.fileName}
                  </NativeSelectOption>
                ))}
                <NativeSelectOption value="text">Pasted text</NativeSelectOption>
              </NativeSelect>
            </Field>
            {source === "text" && (
              <>
                <NoPatientInfo value={text} />
                <Field label="Preference sheet text" hint="Paste the sheet. It's only used to make the summary and isn't kept.">
                  <Textarea rows={6} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
                </Field>
              </>
            )}
            <Button type="button" variant="outline" className="justify-self-start" disabled={busy || (source === "text" && text.trim().length < 20)} loading={summarize.isPending} onClick={make}>
              <Sparkles /> Summarize
            </Button>
          </div>
        </details>
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </section>
  );
}
