/**
 * Cards at the top of the portal schedule: training progress (POR7), hours this week as a bar
 * toward overtime (POR4, PRT14), and the next shift first (POR5) with the big Clock in button
 * (PRT3), Add to calendar and Directions (POR6), who else is there (POR16), provider documents
 * and site info (POR2, POR9).
 */
import { useState, type ReactNode } from "react";
import { Car, DoorOpen, FileText, GraduationCap, IdCard, MapPin, Monitor, Navigation, Phone, Users } from "lucide-react";
import { directionsUrl, GENDER_PREFERENCE_LABEL, type PortalShift } from "@scribe-ops/shared";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { fmtDay, fmtShiftWhen, useLocale, useT } from "@/lib/i18n";
import { openDocument, useHours, usePrep, useTraining } from "./api";
import { ProviderTips } from "./handoff";
import { GoogleCalendarMark } from "@/components/ui/brand-marks";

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
          <GraduationCap className="text-link size-4" aria-hidden /> {t("Your training")}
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
  const near = !over && room <= 5;
  const day = (d: string) => fmtDay(locale, d, { month: "short", day: "numeric" });
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <Progress
          value={h.week.hours}
          max={h.week.limit}
          tone={over ? "destructive" : near ? "warning" : "default"}
          aria-label={`Hours this week: ${fmtH(h.week.hours)} of ${h.week.limit}`}
          label={
            <span>
              <span className="font-semibold tabular-nums">{t("{n} h", { n: fmtH(h.week.hours) })}</span> <span className="text-muted-foreground">this week</span>
            </span>
          }
          showValue={over ? t("Over the {limit}-hour overtime limit", { limit: h.week.limit }) : t("{n} hours before overtime", { n: fmtH(room) })}
        />
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("Pay period {from} to {to}", { from: day(h.payPeriod.start), to: day(h.payPeriod.end) })}: {fmtH(h.payPeriod.hours)}&nbsp;hours scheduled,{" "}
          {fmtH(h.payPeriod.worked)}&nbsp;hours worked so far
        </p>
      </CardContent>
    </Card>
  );
}

/** "Add to Google Calendar" for one shift (POR6), as a ready-filled event. */
function googleCalendarUrl(p: { startsAt: string; endsAt: string; providerName: string; siteName: string; site: { address: string | null } }) {
  const z = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: `Scribe shift: ${p.providerName}`,
    dates: `${z(p.startsAt)}/${z(p.endsAt)}`,
    location: p.site.address ?? p.siteName,
    details: `${p.siteName}. From Roster.`,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

/**
 * The next shift, first on the schedule. `hero` is the big Clock in button: it goes inside this card
 * when it's for this shift, and in its own card above it otherwise.
 */
export function PrepCardView({ hero, heroShiftId, shifts, anchor, children }: { hero?: ReactNode; heroShiftId?: string | null; shifts?: PortalShift[]; /** Where the week strip jumps for this day. */ anchor?: string; /** This shift's actions. */ children?: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const q = usePrep();
  const [docError, setDocError] = useState(false);
  const p = q.data;
  const ownHero = hero && (!p || p.shiftId !== heroShiftId) ? (
    <Card className="py-0">
      <CardContent className="px-4 py-3">{hero}</CardContent>
    </Card>
  ) : null;
  if (!p) return ownHero;
  const coworkers = shifts?.find((s) => s.id === p.shiftId)?.coworkers ?? [];
  const info: [typeof MapPin, string, string | null][] = [
    [MapPin, t("Address"), p.site.address],
    [DoorOpen, t("Entrance"), p.site.entrance],
    [Car, t("Parking"), p.site.parking],
    [IdCard, "Badge", p.site.badge ?? null],
    [Phone, t("Clinic contact"), p.site.clinicContact],
    [Monitor, t("Health record (EHR)"), p.site.ehr],
  ];
  return (
    <>
    {ownHero}
    <Card id={anchor} className="scroll-mt-32 py-0" aria-labelledby="next-shift-title">
      <CardContent className="space-y-3 px-4 py-3">
        <div>
          <h2 id="next-shift-title" className="text-title-card mb-1 font-semibold">
            {t("Next shift")}
          </h2>
          <div className="font-medium tabular-nums">{fmtShiftWhen(locale, p)}</div>
          <div className="text-sm">
            {p.providerName}
            {p.specialty && <span className="text-muted-foreground">, {p.specialty}</span>}
          </div>
          <div className="text-muted-foreground text-xs">{p.siteName}</div>
          <div className="mt-1.5 flex flex-wrap gap-inner">
            {p.precharted && <Badge variant="info">{t("Precharted")}</Badge>}
            {p.remote && <Badge variant="secondary">{t("Remote")}</Badge>}
            {p.language && <Badge variant="secondary">{t("Speaks {language}", { language: p.language })}</Badge>}
            {p.genderPreference && <Badge variant="secondary">{t(GENDER_PREFERENCE_LABEL[p.genderPreference])}</Badge>}
          </div>
          {p.postNote && <p className="text-muted-foreground mt-1 text-xs">“{p.postNote}”</p>}
          {coworkers.length > 0 && (
            <p className="text-muted-foreground mt-1.5 flex items-start gap-inner text-xs">
              <Users className="mt-px size-3.5 shrink-0" aria-hidden /> Also scribing there that day: {coworkers.join(", ")}
            </p>
          )}
        </div>
        {!ownHero && hero}
        {children}
        <div className="flex flex-wrap gap-stack">
          <Button size="sm" variant="outline" asChild>
            <a href={googleCalendarUrl(p)} target="_blank" rel="noreferrer">
              <GoogleCalendarMark /> Add to Google Calendar
            </a>
          </Button>
          {!p.remote && p.site.address && (
            <Button size="sm" variant="outline" asChild>
              <a href={directionsUrl(p.site.address, navigator.userAgent)} target="_blank" rel="noreferrer">
                <Navigation /> Directions
              </a>
            </Button>
          )}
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
        {p.preferencePoints && p.preferencePoints.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs font-medium">{t("Key preferences")}</div>
            <ul className="list-disc space-y-0.5 pl-5 text-sm" aria-label={t("Key preferences")}>
              {p.preferencePoints.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </div>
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
    </>
  );
}

