/**
 * Scribe portal: Me. My contact details (POR5), language (POR6), calendar link (POR1),
 * preferred days, sites and hours (POR3), weekly unavailable times (OFF6, warning only),
 * my record (POR10) and thank-yous (POR11), plus the install guide (MOB3) and the tour (POR12).
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { CalendarPlus, Copy, Heart, Smartphone, Trash2 } from "lucide-react";
import { WEEKDAY_SHORT, type RecurringUnavailability, type ScribePreferences } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { DensityToggle } from "@/components/density-toggle";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtDay, LOCALES, setLocale, useLocale, useT, type Locale } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { portalError, useOnFile, useKudos, usePortalSites, useProfile, useProfileActions, useStats, useUnavailability } from "./api";
import { showTour } from "./tour";
import { FollowSection, HomeZipField } from "./shift-tools";
import { TrainingSignoffSection } from "./training-signoff";
import { MyTipsSection } from "./handoff";
import { DocumentsLink, PhotoSection, WeeklyEmailSection, WorkHistorySection } from "./me-extras";

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** "Tuesdays after 15:00", translated. */
function describe(t: ReturnType<typeof useT>, u: Pick<RecurringUnavailability, "weekday" | "startTime" | "endTime">): string {
  const day = t(WEEKDAY_PLURAL[u.weekday]!);
  if (u.startTime && u.endTime) return t("{day} {from}–{to}", { day, from: u.startTime, to: u.endTime });
  if (u.startTime) return t("{day} after {time}", { day, time: u.startTime });
  if (u.endTime) return t("{day} before {time}", { day, time: u.endTime });
  return t("{day} (all day)", { day });
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-title-card font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground text-xs">{description}</p>}
      </div>
      <Card className="py-0">
        <CardContent className="space-y-3 px-4 py-3">{children}</CardContent>
      </Card>
    </section>
  );
}

export function MePage() {
  const t = useT();
  useDocumentTitle(t("Me"));
  const me = useMe();
  if (!me.scribeId) {
    return (
      <div className="space-y-4">
        <PageHeader title={t("Me")} />
        <LanguageSection />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageHeader title={me.name} description={me.email} />
      <TrainingSignoffSection />
      <Section title="Profile photo">
        <PhotoSection />
      </Section>
      <OnFileSection />
      <ContactSection />
      <Section title="Emails">
        <WeeklyEmailSection />
      </Section>
      <LanguageSection />
      <Section title="Display" description="Applies to Roster on this device.">
        <DensityToggle />
      </Section>
      <CalendarSection />
      <PreferencesSection />
      <Section title={t("Open shift alerts")} description={t("Follow the providers and sites you like working with.")}>
        <FollowSection />
      </Section>
      <Section title={t("Shifts near you")}>
        <HomeZipField />
      </Section>
      <UnavailableSection />
      <Section title="Provider tips" description="Leave a tip for the next scribe who works with a provider. No patient information.">
        <MyTipsSection />
      </Section>
      <RecordSection />
      <Section title="My work history" description="Your worked shifts and hours for any dates, as a spreadsheet.">
        <WorkHistorySection />
      </Section>
      <Section title={t("Help")}>
        <div className="flex flex-wrap gap-stack">
          <Button size="sm" variant="outline" asChild>
            <Link to="/install">
              <Smartphone /> {t("Put Roster on your phone")}
            </Link>
          </Button>
          <DocumentsLink />
          <Button size="sm" variant="ghost" onClick={showTour}>
            {t("Show the tour again")}
          </Button>
        </div>
      </Section>
    </div>
  );
}

/** Everything on file about me (docs/adr/0023), read-only: my chief scribe changes it. */
function OnFileSection() {
  const t = useT();
  const locale = useLocale();
  const on = useFlag("scribe_profiles");
  const q = useOnFile();
  if (!on) return null;
  if (q.isPending) return <Skeleton className="h-40" />;
  if (!q.data) return null;
  const p = q.data;
  const day = (d: string | null) => (d ? fmtDay(locale, d, { month: "short", day: "numeric", year: "numeric" }) : t("Not on file"));
  const rows: [string, string][] = [
    [t("Division"), p.divisionNames.length ? p.divisionNames.join(", ") : t("Not on file")],
    [t("Chief scribe"), p.chiefs.length ? p.chiefs.join(", ") : t("Senior Chief Scribe")],
    [t("Employee ID"), p.employeeId ?? t("Not on file")],
    [t("Start date"), day(p.startDate)],
    ...(p.soloFrom ? [[t("Solo from"), day(p.soloFrom)] as [string, string]] : []),
    ...(p.lastDayAvailable ? [[t("Last day"), day(p.lastDayAvailable)] as [string, string]] : []),
    [t("Trained at"), p.sites.length ? p.sites.map((s) => s.name).join(", ") : t("No site training yet")],
    [t("Other languages"), p.languages.length ? p.languages.join(", ") : t("None")],
    ...(p.skills.length ? [[t("Skills"), p.skills.join(", ")] as [string, string]] : []),
  ];
  return (
    <Section title={t("On file")} description={t("What Roster has about you. If something is wrong, tell your chief scribe.")}>
      <dl className="divide-y text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-stack py-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function ContactSection() {
  const t = useT();
  const toast = useToast();
  const profile = useProfile();
  const { profile: save } = useProfileActions();
  const directoryOn = useFlag("scribe_profiles");
  const [form, setForm] = useState({ phone: "", personalEmail: "", phoneHidden: false });
  useEffect(() => {
    if (profile.data) setForm({ phone: profile.data.phone ?? "", personalEmail: profile.data.personalEmail ?? "", phoneHidden: !!profile.data.phoneHidden });
  }, [profile.data]);
  if (profile.isPending) return <Skeleton className="h-28" />;
  return (
    <Section title={t("Contact details")} description={t("Your chief scribe uses these to reach you. Your work email can't be changed here.")}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            { phone: form.phone.trim() || null, personalEmail: form.personalEmail.trim() || null, ...(directoryOn ? { phoneHidden: form.phoneHidden } : {}) },
            { onSuccess: () => toast(t("Saved")) },
          );
        }}
      >
        <div className="grid gap-stack sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="me-phone">{t("Phone")}</Label>
            <Input id="me-phone" type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="me-email">{t("Personal email")}</Label>
            <Input
              id="me-email"
              type="email"
              autoComplete="email"
              maxLength={200}
              value={form.personalEmail}
              onChange={(e) => setForm({ ...form, personalEmail: e.target.value })}
            />
          </div>
        </div>
        {directoryOn && (
          <label className="flex items-start gap-stack text-sm">
            <Checkbox className="mt-0.5" checked={!form.phoneHidden} onChange={(e) => setForm({ ...form, phoneHidden: !e.target.checked })} />
            <span>
              {t("Show my phone to other scribes")}
              <span className="text-muted-foreground block text-xs">{t("So colleagues can call or text you about swaps. Managers always see it.")}</span>
            </span>
          </label>
        )}
        {save.isError && (
          <Alert variant="destructive">
            <AlertDescription>{t("Check the email address and try again.")}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" size="sm" loading={save.isPending}>
          {t("Save")}
        </Button>
      </form>
    </Section>
  );
}

function LanguageSection() {
  const t = useT();
  const locale = useLocale();
  return (
    <Section title={t("Language")}>
      <div className="flex flex-wrap items-center gap-stack">
        <NativeSelect aria-label={t("Language")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
          {LOCALES.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </NativeSelect>
        {locale === "es" && <p className="text-muted-foreground text-xs">{t("Some details, like warnings and shift badges, are still in English.")}</p>}
      </div>
    </Section>
  );
}

function CalendarSection() {
  const t = useT();
  const toast = useToast();
  const profile = useProfile();
  const { feedOn, feedOff } = useProfileActions();
  const url = profile.data?.calendarFeedUrl ?? null;
  const webcal = url?.replace(/^https?:/, "webcal:");
  const copy = () =>
    url &&
    navigator.clipboard
      .writeText(url)
      .then(() => toast(t("Link copied")))
      .catch(() => toast(t("Couldn't copy. Select the link and copy it.")));
  return (
    <Section
      title={t("Calendar link")}
      description={t("Your shifts in Google or Apple Calendar, updated on their own. Anyone with the link can see your shifts, so keep it to yourself.")}
    >
      {!url ? (
        <Button size="sm" loading={feedOn.isPending} onClick={() => feedOn.mutate()}>
          <CalendarPlus /> {t("Turn on calendar link")}
        </Button>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-stack">
            <Input readOnly value={url} aria-label={t("Calendar link")} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <Button size="icon" variant="outline" onClick={copy} aria-label={t("Copy link")}>
              <Copy />
            </Button>
          </div>
          <div className="flex flex-wrap gap-stack">
            <Button size="sm" variant="outline" asChild>
              <a href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal ?? "")}`} target="_blank" rel="noreferrer">
                {t("Add to Google Calendar")}
              </a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={webcal}>{t("Add to Apple Calendar")}</a>
            </Button>
          </div>
          <div className="flex flex-wrap gap-stack">
            <Button size="sm" variant="ghost" loading={feedOn.isPending} onClick={() => feedOn.mutate(undefined, { onSuccess: () => toast(t("New link made. The old one stopped working.")) })}>
              {t("Reset link")}
            </Button>
            <Button size="sm" variant="ghost" loading={feedOff.isPending} onClick={() => feedOff.mutate()}>
              {t("Turn off")}
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}

function PreferencesSection() {
  const t = useT();
  const toast = useToast();
  const profile = useProfile();
  const sites = usePortalSites();
  const { preferences: save } = useProfileActions();
  const [p, setP] = useState<ScribePreferences | null>(null);
  useEffect(() => {
    if (profile.data) setP(profile.data.preferences);
  }, [profile.data]);
  if (!p) return <Skeleton className="h-40" />;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Section title={t("What I like to work")} description={t("Helps your chief scribe offer you the right shifts. Leave anything blank for no preference.")}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(p, { onSuccess: () => toast(t("Saved")) });
        }}
      >
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-medium">{t("Days")}</legend>
          <div className="flex flex-wrap gap-inner">
            {WEEKDAY_ORDER.map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={p.days.includes(d) ? "default" : "outline"}
                aria-pressed={p.days.includes(d)}
                onClick={() => setP({ ...p, days: toggle(p.days, d) })}
              >
                {t(WEEKDAY_SHORT[d]!)}
              </Button>
            ))}
          </div>
        </fieldset>
        {sites.data && sites.data.length > 0 && (
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-medium">{t("Sites")}</legend>
            <div className="grid gap-inner sm:grid-cols-2">
              {sites.data.map((s) => (
                <label key={s.id} className="flex items-center gap-stack text-sm">
                  <Checkbox checked={p.siteIds.includes(s.id)} onChange={() => setP({ ...p, siteIds: toggle(p.siteIds, s.id) })} />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-3 gap-stack">
          <div className="space-y-1">
            <Label htmlFor="pref-start" className="text-xs">
              {t("Start after")}
            </Label>
            <Input id="pref-start" type="time" value={p.earliestStart ?? ""} onChange={(e) => setP({ ...p, earliestStart: e.target.value || null })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pref-end" className="text-xs">
              {t("Done by")}
            </Label>
            <Input id="pref-end" type="time" value={p.latestEnd ?? ""} onChange={(e) => setP({ ...p, latestEnd: e.target.value || null })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pref-hours" className="text-xs">
              {t("Hours a week")}
            </Label>
            <Input
              id="pref-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={80}
              value={p.maxHoursPerWeek ?? ""}
              onChange={(e) => setP({ ...p, maxHoursPerWeek: e.target.value ? Math.min(80, Math.max(1, Math.round(Number(e.target.value)))) : null })}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pref-note" className="text-xs">
            {t("Anything else")}
          </Label>
          <Input
            id="pref-note"
            maxLength={200}
            placeholder={t("e.g. Mornings only during the semester")}
            value={p.note ?? ""}
            onChange={(e) => setP({ ...p, note: e.target.value || null })}
          />
        </div>
        {save.isError && (
          <Alert variant="destructive">
            <AlertDescription>{t(portalError(save.error) ?? "")}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" size="sm" loading={save.isPending}>
          {t("Save")}
        </Button>
      </form>
    </Section>
  );
}

function UnavailableSection() {
  const t = useT();
  const toast = useToast();
  const list = useUnavailability();
  const { addUnavailable, removeUnavailable } = useProfileActions();
  const [weekday, setWeekday] = useState(2);
  const [mode, setMode] = useState<"after" | "before" | "between" | "all">("after");
  const [from, setFrom] = useState("15:00");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const startTime = mode === "after" || mode === "between" ? from || null : null;
  const endTime = mode === "before" || mode === "between" ? to || null : null;
  const valid = mode === "all" || (mode === "after" && !!startTime) || (mode === "before" && !!endTime) || (mode === "between" && !!startTime && !!endTime && startTime < endTime);
  return (
    <Section
      title={t("Times I'm usually not available")}
      description={t("For school or a second job, e.g. every Tuesday after 3 pm. Your chief scribe sees it when scheduling. It doesn't stop you picking up shifts.")}
    >
      {list.data && list.data.length > 0 && (
        <ul className="divide-y rounded-control border text-sm">
          {list.data.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-stack px-3 py-1.5">
              <span>
                {describe(t, u)}
                {u.note && <span className="text-muted-foreground ml-2 text-xs">{u.note}</span>}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("Remove")}
                loading={removeUnavailable.isPending && removeUnavailable.variables === u.id}
                onClick={() => removeUnavailable.mutate(u.id)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          addUnavailable.mutate(
            { weekday, startTime, endTime, note: note.trim() || null },
            {
              onSuccess: () => {
                setNote("");
                toast(t("Added"));
              },
            },
          );
        }}
      >
        <div className="flex flex-wrap items-end gap-stack">
          <NativeSelect aria-label={t("Day")} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {WEEKDAY_ORDER.map((d) => (
              <option key={d} value={d}>
                {t(WEEKDAY_SHORT[d]!)}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label={t("When")} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="after">{t("after")}</option>
            <option value="before">{t("before")}</option>
            <option value="between">{t("between")}</option>
            <option value="all">{t("all day")}</option>
          </NativeSelect>
          {(mode === "after" || mode === "between") && <Input type="time" aria-label={t("From")} className="w-28" value={from} onChange={(e) => setFrom(e.target.value)} />}
          {(mode === "before" || mode === "between") && <Input type="time" aria-label={t("To")} className="w-28" value={to} onChange={(e) => setTo(e.target.value)} />}
        </div>
        <Input maxLength={120} placeholder={t("Note (optional), e.g. Class")} value={note} onChange={(e) => setNote(e.target.value)} aria-label={t("Note")} />
        <NoPatientInfo />
        {addUnavailable.isError && (
          <Alert variant="destructive">
            <AlertDescription>{t(portalError(addUnavailable.error) ?? "")}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" size="sm" variant="outline" disabled={!valid} loading={addUnavailable.isPending}>
          {t("Add")}
        </Button>
      </form>
    </Section>
  );
}

function RecordSection() {
  const t = useT();
  const locale = useLocale();
  const stats = useStats();
  const kudos = useKudos();
  const s = stats.data;
  const tiles: [string, number | string][] = s
    ? [
        [t("Shifts worked"), s.worked],
        [t("Hours"), Math.round(s.hours)],
        [t("Picked up"), s.pickedUp],
        [t("Covered for others"), s.covered],
        [t("Time off requests"), s.timeOffRequests],
        [t("Call-outs"), s.callOuts],
      ]
    : [];
  return (
    <Section title={t("My record")} description={s ? t("The last {n} days.", { n: s.days }) : undefined}>
      {stats.isPending ? (
        <Skeleton className="h-16" />
      ) : (
        <dl className="grid grid-cols-3 gap-stack">
          {tiles.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {kudos.data && kudos.data.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <div className="flex items-center gap-inner text-xs font-medium">
            <Heart className="size-3.5 text-status-callout-foreground" aria-hidden /> {t("Thank-yous")}
          </div>
          <ul className="space-y-2">
            {kudos.data.map((k) => (
              <li key={k.id} className="text-sm">
                <p>“{k.message}”</p>
                <p className="text-muted-foreground text-xs">
                  {k.fromName} · {fmtDay(locale, k.createdAt.slice(0, 10))}
                  {k.shiftLabel && ` · ${k.shiftLabel}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
