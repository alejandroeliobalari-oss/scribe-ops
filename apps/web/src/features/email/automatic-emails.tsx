/**
 * Automatic emails (thread "Control automated shift emails and templates"): every email Roster
 * sends on its own about shifts, as one row per situation: when it goes out, who gets it, on or
 * off, its timing, and a link to its wording. Settings save as soon as you change them.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, PenLine, Stethoscope, UserRound, Users } from "lucide-react";
import type { EmailSettingsInput, EmailSwitch, EmailTemplate, EmailTemplateSystemKey, TemplateStats } from "@scribe-ops/shared";
import { useEmailStatus } from "@/components/email/google-status";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { liveKey } from "@/lib/live";

interface EmailLine {
  template: EmailTemplateSystemKey;
  to: string;
  team?: boolean;
}

interface Situation {
  id: string;
  when: string;
  hint?: string;
  switchKey: EmailSwitch;
  emails: EmailLine[];
  timing?: (form: EmailSettingsInput, set: Setter) => ReactNode;
}
type Setter = <K extends keyof EmailSettingsInput>(k: K, v: EmailSettingsInput[K]) => void;

const hourLabel = (h: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(2027, 0, 1, h));

const SCRIBE_SITUATIONS: Situation[] = [
  {
    id: "pickup",
    when: "A scribe picks up a shift in the scribe portal",
    switchKey: "pickupEmailsOn",
    emails: [
      { template: "pickup_confirmation", to: "The scribe who picked it up" },
      { template: "posted_shift_taken", to: "The scribe who posted it, if they did" },
    ],
  },
  {
    id: "assigned",
    when: "You or a Chief Scribe put a scribe on a shift",
    hint: "From the calendar, Coverage, smart assign or a swap.",
    switchKey: "assignEmailsOn",
    emails: [{ template: "assigned_confirmation", to: "The scribe now on the shift" }],
  },
  {
    id: "released",
    when: "A scribe comes off a shift",
    hint: "Their time off or call-out was approved, or someone else was put on it.",
    switchKey: "releasedEmailsOn",
    emails: [{ template: "scribe_released", to: "The scribe who came off it" }],
  },
  {
    id: "reminder",
    when: "The day before each shift",
    switchKey: "shiftRemindersOn",
    emails: [{ template: "shift_reminder", to: "The scribe on the shift" }],
    timing: (form, set) => (
      <TimingLine label="Send from">
        <NativeSelect aria-label="Reminder hour" value={form.reminderHour} onChange={(e) => set("reminderHour", Number(e.target.value))}>
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>
              {hourLabel(h)}
            </option>
          ))}
        </NativeSelect>
        <span>the day before, site time</span>
      </TimingLine>
    ),
  },
];

const PROVIDER_SITUATIONS: Situation[] = [
  {
    id: "open",
    when: "A shift loses its scribe",
    hint: "The email says why: time off, a call-out, a scribe leaving and so on.",
    switchKey: "providerOpenNoticesOn",
    emails: [{ template: "provider_unfilled", to: "The provider", team: true }],
    timing: (form, set) => (
      <TimingLine label="Send">
        <NativeSelect aria-label="When to send the open-shift email" value={form.openNoticeTiming} onChange={(e) => set("openNoticeTiming", e.target.value as EmailSettingsInput["openNoticeTiming"])}>
          <option value="right_away">as soon as the shift opens, however far ahead</option>
          <option value="days_before">once the shift is this close</option>
        </NativeSelect>
        {form.openNoticeTiming === "days_before" && (
          <>
            <NumberBox label="Days before the shift" value={form.openNoticeDays} min={1} max={120} onCommit={(v) => set("openNoticeDays", v)} />
            <span>days before</span>
          </>
        )}
      </TimingLine>
    ),
  },
  {
    id: "still-open",
    when: "A shift they were told about is still open close to the day",
    hint: "Only when the first email went out before this point, so nobody gets two in a row.",
    switchKey: "stillOpenReminderOn",
    emails: [{ template: "provider_still_open", to: "The provider", team: true }],
    timing: (form, set) => (
      <TimingLine label="Send">
        <NumberBox label="Days before the shift for the still-looking email" value={form.stillOpenReminderDays} min={1} max={60} onCommit={(v) => set("stillOpenReminderDays", v)} />
        <span>days before the shift</span>
      </TimingLine>
    ),
  },
  {
    id: "covered",
    when: "A shift they were told about gets a scribe",
    switchKey: "coverageFoundOn",
    emails: [{ template: "provider_coverage_found", to: "The provider", team: true }],
  },
  {
    id: "changed",
    when: "The scribe on a shift changes",
    hint: "When the provider wasn't told the shift was open, they get a plain scribe update instead.",
    switchKey: "providerNoticesOn",
    emails: [{ template: "provider_notice", to: "The provider", team: true }],
  },
];

export function AutomaticEmails({
  templates,
  stats,
  onEdit,
}: {
  templates: EmailTemplate[] | undefined;
  stats: TemplateStats[] | undefined;
  onEdit: (templateId: string) => void;
}) {
  const status = useEmailStatus();
  const saved = status.data?.settings;
  const [form, setForm] = useState<EmailSettingsInput | null>(null);
  useEffect(() => {
    if (saved) setForm(saved);
  }, [saved]);
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (s: EmailSettingsInput) => api<EmailSettingsInput>("/api/email/settings", { method: "PUT", body: JSON.stringify(s) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: liveKey("email", "status") });
      toast("Automatic emails saved.");
    },
    onError: () => {
      if (saved) setForm(saved);
      toast("That didn't work. Check your connection and try again.");
    },
  });

  if (!form || !templates) return <Skeleton className="h-96" />;
  const set: Setter = (k, v) => {
    const next = { ...form, [k]: v };
    setForm(next);
    save.mutate(next);
  };
  const tplByKey = new Map(templates.filter((t) => t.systemKey).map((t) => [t.systemKey!, t]));
  const statsFor = (id?: string) => stats?.find((s) => s.templateId === id);
  const row = (s: Situation) => <SituationRow key={s.id} s={s} form={form} set={set} tplByKey={tplByKey} statsFor={statsFor} onEdit={onEdit} />;

  return (
    <div className="space-y-group">
      <p className="text-muted-foreground max-w-reading text-sm">
        Every email Roster sends on its own when a shift changes. Turn each one on or off, choose when it goes out, and change its wording. Emails go from your Gmail
        once Google is connected; until then they wait in <Link className="text-link underline underline-offset-2" to="/settings?page=email">Settings › Email</Link> for you to send.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-stack">
            <UserRound className="size-4" /> To scribes
          </CardTitle>
          <CardDescription>Sent to each scribe's personal email.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y px-0">
          {SCRIBE_SITUATIONS.map(row)}
          <div className="px-5 pt-3 text-sm">
            <TimingLine label="Assign and no-longer-needed emails only for shifts in the next">
              <NumberBox label="Days ahead for scribe assign emails" value={form.scribeEmailDays} min={1} max={365} onCommit={(v) => set("scribeEmailDays", v)} />
              <span>days, so a big schedule change doesn't flood inboxes.</span>
            </TimingLine>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-stack">
            <Stethoscope className="size-4" /> To providers and their teams
          </CardTitle>
          <CardDescription>Sent to the provider's email on their provider page.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y px-0">
          <div className="flex items-start justify-between gap-group px-5 pb-3">
            <SwitchText
              id="team-copies"
              label="Copy the provider's team"
              hint={
                <>
                  Everyone listed under Team emails on a provider's page (office manager, medical assistants) gets the same email. Add them on the{" "}
                  <Link className="text-link underline underline-offset-2" to="/providers">Providers</Link> page.
                </>
              }
            />
            <Switch checked={form.providerTeamCopiesOn} onCheckedChange={(v) => set("providerTeamCopiesOn", v)} aria-labelledby="team-copies-label" aria-describedby="team-copies-hint" />
          </div>
          {PROVIDER_SITUATIONS.map(row)}
        </CardContent>
      </Card>

      <ExampleCard form={form} />

      <p className="text-muted-foreground text-sm">
        Also automatic: the provider weekly preview and clinic contact notices, in <Link className="text-link underline underline-offset-2" to="/settings?page=messaging">Settings › Messaging</Link>.
      </p>
    </div>
  );
}

function SituationRow({
  s,
  form,
  set,
  tplByKey,
  statsFor,
  onEdit,
}: {
  s: Situation;
  form: EmailSettingsInput;
  set: Setter;
  tplByKey: Map<EmailTemplateSystemKey, EmailTemplate>;
  statsFor: (id?: string) => TemplateStats | undefined;
  onEdit: (id: string) => void;
}) {
  const id = useId();
  const on = form[s.switchKey];
  return (
    <section className="space-y-2 px-5 py-3" aria-labelledby={`${id}-label`} data-testid={`auto-${s.id}`}>
      <div className="flex items-start justify-between gap-group">
        <SwitchText id={id} label={s.when} hint={s.hint} off={!on} />
        <Switch checked={on} onCheckedChange={(v) => set(s.switchKey, v)} aria-labelledby={`${id}-label`} />
      </div>
      <ul className="space-y-1" aria-label={on ? undefined : "Off: these emails don't go out"}>
        {s.emails.map((e) => {
          const tpl = tplByKey.get(e.template);
          const st = statsFor(tpl?.id);
          return (
            <li key={e.template} className="flex flex-wrap items-center gap-x-stack gap-y-1 text-sm">
              <ArrowRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
              <span className="font-medium">{tpl?.name ?? e.template}</span>
              <span className="text-muted-foreground">to {e.to.charAt(0).toLowerCase() + e.to.slice(1)}</span>
              {e.team && form.providerTeamCopiesOn && (
                <Badge variant="secondary">
                  <Users /> + team
                </Badge>
              )}
              <span className="text-muted-foreground text-xs">{st?.lastSentAt ? `Last sent ${formatRelative(st.lastSentAt)} · ${st.sentThisMonth} this month` : "Not sent yet"}</span>
              {tpl && (
                <Button size="sm" variant="ghost" className="h-7" onClick={() => onEdit(tpl.id)}>
                  <PenLine /> Edit wording
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {on && s.timing?.(form, set)}
    </section>
  );
}

function SwitchText({ id, label, hint, off }: { id: string; label: string; hint?: ReactNode; off?: boolean }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-stack text-sm font-medium">
        <span id={`${id}-label`}>{label}</span>
        {off && <Badge variant="outline">Off</Badge>}
      </div>
      {hint && (
        <div className="text-muted-foreground text-sm" id={`${id}-hint`}>
          {hint}
        </div>
      )}
    </div>
  );
}

function TimingLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-stack text-sm">
      <span>{label}</span>
      {children}
    </div>
  );
}

/** A small number field that saves when you leave it (or press Enter), not on every keystroke. */
function NumberBox({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || n < min || n > max) return setText(String(value));
    if (n !== value) onCommit(n);
  };
  return (
    <Input
      aria-label={label}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      className="h-8 w-20"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}

/** Ale's long time-off case, step by step, as the switches stand now. */
function ExampleCard({ form }: { form: EmailSettingsInput }) {
  const team = form.providerTeamCopiesOn ? " and their team" : "";
  const steps: { text: string; on: boolean }[] = [
    {
      text: `Day 0, time off approved two months ahead: the scribe gets “No longer needed on a shift”.`,
      on: form.releasedEmailsOn && form.scribeEmailDays >= 60,
    },
    {
      text:
        form.openNoticeTiming === "right_away"
          ? `Same day: the provider${team} hear the shift is open because of the scheduled scribe's time off.`
          : `${form.openNoticeDays} days before the shift: the provider${team} hear it's open because of the scheduled scribe's time off.`,
      on: form.providerOpenNoticesOn,
    },
    { text: `${form.stillOpenReminderDays} days before, if it's still open: the provider${team} get “still looking”.`, on: form.stillOpenReminderOn },
    { text: "A scribe picks it up: they get a confirmation.", on: form.pickupEmailsOn },
    { text: `The provider${team} get “coverage found”.`, on: form.coverageFoundOn },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Example: time off two months ahead</CardTitle>
        <CardDescription>What goes out with the switches above.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="space-y-1.5 text-sm">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-stack">
              <Badge variant={s.on ? "success" : "outline"} className="mt-0.5 w-10 justify-center">
                {s.on ? "On" : "Off"}
              </Badge>
              <span className={s.on ? "" : "text-muted-foreground line-through"}>{s.text}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
