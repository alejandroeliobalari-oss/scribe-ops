/**
 * Bulk edit scribes (ADM5, workstream 5, docs/adr/0029): change division, skills or status of
 * the selected scribes at once. Divisions are senior roles only (docs/adr/0023); a Chief Scribe's
 * edits skip scribes outside their divisions, and the result says who was skipped.
 */
import { useState } from "react";
import { X } from "lucide-react";
import { BULK_STATUSES, BULK_STATUS_LABELS, SUGGESTED_SKILLS, seesAllDivisions, type BulkResult, type BulkStatus, type DivisionView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useAct } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";

type Action = "addDivision" | "removeDivision" | "addSkill" | "removeSkill" | "status";

export function BulkBar({ ids, divisions, onClear }: { ids: string[]; divisions: DivisionView[]; onClear: () => void }) {
  const me = useMe();
  const toast = useToast();
  const senior = seesAllDivisions(me.role);
  const [action, setAction] = useState<Action>("addSkill");
  const [value, setValue] = useState("");
  const run = useAct(() => {
    const body: Record<string, unknown> = { scribeIds: ids };
    if (action === "addDivision") body.addDivisionId = value;
    if (action === "removeDivision") body.removeDivisionId = value;
    if (action === "addSkill") body.addSkill = value.trim();
    if (action === "removeSkill") body.removeSkill = value.trim();
    if (action === "status") body.status = value as BulkStatus;
    return post<BulkResult>("/api/talent/bulk", body);
  }, ["scribe"]);
  const needsDivision = action === "addDivision" || action === "removeDivision";
  const isSkill = action === "addSkill" || action === "removeSkill";
  return (
    <div role="region" aria-label="Bulk edit" className="bg-card sticky top-2 z-sticky flex flex-wrap items-end gap-stack rounded-card border p-3 shadow-raised">
      <div className="text-sm font-medium" aria-live="polite">
        {ids.length} selected
      </div>
      <div className="space-y-1">
        <Label htmlFor="bulk-action">Change</Label>
        <NativeSelect id="bulk-action" value={action} onChange={(e) => (setAction(e.target.value as Action), setValue(""))} className="w-44">
          <option value="addSkill">Add a skill</option>
          <option value="removeSkill">Remove a skill</option>
          <option value="status">Set status</option>
          {senior && <option value="addDivision">Add to a division</option>}
          {senior && <option value="removeDivision">Remove from a division</option>}
        </NativeSelect>
      </div>
      <div className="min-w-40 flex-1 space-y-1">
        <Label htmlFor="bulk-value">{needsDivision ? "Division" : isSkill ? "Skill" : "Status"}</Label>
        {needsDivision ? (
          <NativeSelect id="bulk-value" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose a division</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </NativeSelect>
        ) : isSkill ? (
          <>
            <Input id="bulk-value" list="bulk-skills" value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} placeholder="e.g. ED" />
            <datalist id="bulk-skills">
              {SUGGESTED_SKILLS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </>
        ) : (
          <NativeSelect id="bulk-value" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose a status</option>
            {BULK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {BULK_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      <Button
        disabled={!ids.length || !value.trim() || run.isPending}
        onClick={() =>
          run.mutate(undefined, {
            onSuccess: (r) => {
              toast(
                `Changed ${r.changed} scribe${r.changed === 1 ? "" : "s"}${r.skipped.length ? `. Skipped ${r.skipped.map((s) => s.name).join(", ")} (other divisions: send a change request)` : ""}.`,
              );
              setValue("");
              if (!r.skipped.length) onClear();
            },
            onError: (e) => toast(errText(e)),
          })
        }
      >
        Apply to {ids.length}
      </Button>
      <Button variant="ghost" size="icon" aria-label="Stop selecting" onClick={onClear}>
        <X />
      </Button>
    </div>
  );
}
