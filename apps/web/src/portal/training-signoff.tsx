/**
 * Scribe portal: trainer sign-off (PEO5, workstream 5, docs/adr/0029). A trainer ticks what their
 * trainee did on their own after each Training Shift; enough full sign-offs suggest a Solo From
 * date to the managers. Shown on Me only to scribes who trained someone in the last 30 days.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import type { SignoffView } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { fmtDay, fmtTime, useLocale, useT } from "@/lib/i18n";
import { useAct } from "@/features/attendance/api";
import { portalError } from "./api";

const useMySignoffs = () => useQuery({ queryKey: liveKey("shift", "portal-signoffs"), queryFn: () => get<{ toSign: SignoffView[]; signed: SignoffView[] }>("/api/portal/training") });

function SignoffItem({ s }: { s: SignoffView }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const [checked, setChecked] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const save = useAct(() => api(`/api/portal/training/${s.shiftId}`, { method: "PUT", body: JSON.stringify({ checked, note: note.trim() || undefined }) }), ["shift"]);
  const day = new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone });
  return (
    <li className="space-y-2 py-row">
      <div className="text-sm">
        <span className="font-medium">{s.traineeName}</span>
        <span className="text-muted-foreground">
          {" "}
          · {fmtDay(locale, day)} {fmtTime(locale, s.startsAt, s.timezone)} · {s.providerName}
        </span>
      </div>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined, { onSuccess: () => toast(t("Signed off. Thank you.")), onError: (err) => toast(t(portalError(err)!)) });
        }}
      >
        <fieldset className="space-y-1.5">
          <legend className="text-muted-foreground text-xs">{t("Tick what they did on their own")}</legend>
          {s.items.map((item, i) => (
            <label key={item.label} className="flex items-start gap-stack text-sm">
              <input
                type="checkbox"
                className="accent-primary mt-0.5 size-5 shrink-0"
                checked={checked.includes(i)}
                onChange={(e) => setChecked(e.target.checked ? [...checked, i] : checked.filter((x) => x !== i))}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <div className="space-y-1">
          <Label htmlFor={`pso-${s.shiftId}`}>{t("Note for the chief scribe (optional)")}</Label>
          <NoPatientInfo value={note} />
          <Textarea id={`pso-${s.shiftId}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {t("Sign off")}
        </Button>
      </form>
    </li>
  );
}

export function TrainingSignoffSection() {
  const t = useT();
  const locale = useLocale();
  const q = useMySignoffs();
  if (!q.data || (!q.data.toSign.length && !q.data.signed.length)) return null;
  return (
    <section id="training" className="scroll-mt-16 space-y-2">
      <div>
        <h2 className="flex items-center gap-inner text-title-card font-semibold">
          <ClipboardCheck className="size-4" aria-hidden /> {t("Training sign-offs")}
        </h2>
        <p className="text-muted-foreground text-xs">{t("After each training shift you lead, tick what your trainee did on their own. It helps set their solo date.")}</p>
      </div>
      <Card className="py-0">
        <CardContent className="px-4">
          {q.data.toSign.length ? (
            <ul className="divide-y">
              {q.data.toSign.map((s) => (
                <SignoffItem key={s.shiftId} s={s} />
              ))}
            </ul>
          ) : (
            <p className="py-3 text-sm">{t("All caught up.")}</p>
          )}
          {q.data.signed.length > 0 && (
            <ul className="divide-y border-t text-sm">
              {q.data.signed.map((s) => (
                <li key={s.shiftId} className="flex items-center justify-between gap-stack py-row">
                  <span>
                    {s.traineeName} · {fmtDay(locale, new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }))}
                  </span>
                  <Badge variant="success">{t("{n} of {total}", { n: s.items.filter((i) => i.checked).length, total: s.items.length })}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
