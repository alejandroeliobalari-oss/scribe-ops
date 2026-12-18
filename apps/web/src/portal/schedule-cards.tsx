/**
 * Cards at the top of the portal schedule: training progress (POR7), hours this week and pay
 * period (POR4), and the prep card for the next shift with provider documents and site
 * info (POR2, POR9).
 */
import { useState } from "react";
import { Car, Clock, DoorOpen, FileText, GraduationCap, MapPin, Monitor, Phone } from "lucide-react";
import { GENDER_PREFERENCE_LABEL } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { fmtDay, fmtShiftWhen, useLocale, useT } from "@/lib/i18n";
import { openDocument, useHours, usePrep, useTraining } from "./api";
import { ProviderTips } from "./handoff";

export function TrainingCard() {
  const t = useT();
  const locale = useLocale();
  const q = useTraining();
  const p = q.data;
  if (!p?.inTraining || !p.soloFrom) return null;
  const total = p.shadowDone + p.shadowScheduled;
  const pct = total ? Math.round((p.shadowDone / total) * 100) : 0;
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex items-center gap-stack text-sm font-semibold">
          <GraduationCap className="text-primary size-4" aria-hidden /> {t("Your training")}
        </div>
        <p className="text-sm">{t("You start solo on {date}.", { date: fmtDay(locale, p.soloFrom, { weekday: "long", month: "long", day: "numeric" }) })}</p>
        {total > 0 && (
          <div className="space-y-1">
            <div className="bg-muted h-2 overflow-hidden rounded-pill" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("Shadow shifts done")}>
              <div className="bg-primary h-full" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-muted-foreground text-xs">{t("{done} of {total} shadow shifts done", { done: p.shadowDone, total })}</p>
          </div>
        )}
        {p.sitesTrained.length > 0 && <p className="text-muted-foreground text-xs">{t("Trained at: {sites}", { sites: p.sitesTrained.join(", ") })}</p>}
      </CardContent>
    </Card>
  );
}

const fmtH = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

export function HoursCard() {
  const t = useT();
  const locale = useLocale();
  const q = useHours();
  const h = q.data;
  if (!h) return null;
  const room = Math.max(0, h.week.limit - h.week.hours);
  const over = h.week.hours > h.week.limit;
  const day = (d: string) => fmtDay(locale, d, { month: "short", day: "numeric" });
  return (
    <Card className="py-0">
      <CardContent className="grid grid-cols-2 gap-stack px-4 py-3">
        <div>
          <div className="text-muted-foreground flex items-center gap-inner text-xs">
            <Clock className="size-3.5" aria-hidden /> {t("This week")}
          </div>
          <div className="text-lg font-semibold tabular-nums">{t("{n} h", { n: fmtH(h.week.hours) })}</div>
          <div className={over ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
            {over ? t("Over the {limit} h overtime limit", { limit: h.week.limit }) : t("{n} h before overtime", { n: fmtH(room) })}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground text-xs">{t("Pay period {from} to {to}", { from: day(h.payPeriod.start), to: day(h.payPeriod.end) })}</div>
          <div className="text-lg font-semibold tabular-nums">{t("{n} h", { n: fmtH(h.payPeriod.hours) })}</div>
          <div className="text-muted-foreground text-xs">{t("{n} h worked so far", { n: fmtH(h.payPeriod.worked) })}</div>
        </div>
      </CardContent>
    </Card>
  );
}

export function PrepCardView() {
  const t = useT();
  const locale = useLocale();
  const q = usePrep();
  const [docError, setDocError] = useState(false);
  const p = q.data;
  if (!p) return null;
  const info: [typeof MapPin, string, string | null][] = [
    [MapPin, t("Address"), p.site.address],
    [DoorOpen, t("Entrance"), p.site.entrance],
    [Car, t("Parking"), p.site.parking],
    [Phone, t("Clinic contact"), p.site.clinicContact],
    [Monitor, t("EHR"), p.site.ehr],
  ];
  return (
    <Card className="selected border-brand/40 py-0">
      <CardContent className="space-y-3 px-4 py-3">
        <div>
          <div className="text-primary text-xs font-semibold">{t("Next shift")}</div>
          <div className="font-medium tabular-nums">{fmtShiftWhen(locale, p)}</div>
          <div className="text-sm">
            {p.providerName}
            {p.specialty && <span className="text-muted-foreground"> · {p.specialty}</span>}
          </div>
          <div className="text-muted-foreground text-xs">{p.siteName}</div>
          <div className="mt-1.5 flex flex-wrap gap-inner">
            {p.precharted && <Badge variant="info">{t("Precharted")}</Badge>}
            {p.remote && <Badge variant="secondary">{t("Remote")}</Badge>}
            {p.language && <Badge variant="secondary">{t("Speaks {language}", { language: p.language })}</Badge>}
            {p.genderPreference && <Badge variant="secondary">{t(GENDER_PREFERENCE_LABEL[p.genderPreference])}</Badge>}
          </div>
          {p.postNote && <p className="text-muted-foreground mt-1 text-xs">“{p.postNote}”</p>}
        </div>
        {info.some(([, , v]) => v) && (
          <dl className="grid gap-inner text-sm">
            {info
              .filter(([, , v]) => v)
              .map(([Icon, label, value]) => (
                <div key={label} className="flex gap-stack">
                  <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                  <dt className="sr-only">{label}</dt>
                  <dd className="min-w-0 break-words">{value}</dd>
                </div>
              ))}
          </dl>
        )}
        {p.documents.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs font-medium">{t("Provider preferences")}</div>
            <div className="flex flex-wrap gap-inner">
              {p.documents.map((d) => (
                <Button
                  key={d.id}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setDocError(false);
                    openDocument(d.id).catch(() => setDocError(true));
                  }}
                >
                  <FileText /> {d.fileName}
                  {d.updated && (
                    <Badge variant="info" className="ml-1">
                      {t("Updated")}
                    </Badge>
                  )}
                </Button>
              ))}
            </div>
            {docError && <p className="text-destructive text-xs">{t("Couldn't open that document. Try again.")}</p>}
          </div>
        )}
        <ProviderTips providerId={p.providerId} providerName={p.providerName} />
      </CardContent>
    </Card>
  );
}

