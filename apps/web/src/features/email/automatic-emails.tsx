/**
 * Automatic emails (docs/adr/0038): the email rules you build. Each rule is "when <trigger>,
 * only if <conditions>, send <email> to <people>, <timing>". The emails Roster used to send on
 * its own are starter rules here, so they can be changed, copied or deleted like any other.
 * Shift reminders stay built in (they follow each site's time of day).
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FlaskConical, PenLine, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  EMAIL_RULE_RECIPIENTS,
  EMAIL_RULE_RECIPIENT_LABEL,
  EMAIL_RULE_TRIGGERS,
  EMAIL_RULE_TRIGGER_HINT,
  EMAIL_RULE_TRIGGER_LABEL,
  OPEN_REASONS,
  OPEN_REASON_LABEL,
  STARTER_EMAIL_RULES,
  emailRuleSentence,
  type DirectoryProvider,
  type EmailRule,
  type EmailRuleInput,
  type EmailRuleRecipient,
  type EmailRuleTestResult,
  type EmailSettingsInput,
  type EmailTemplate,
  type OpenReason,
  type TemplateStats,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useEmailStatus } from "@/components/email/google-status";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/menu";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, del, get, patch, post } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { liveKey } from "@/lib/live";
import { useSites } from "@/features/directory/shared";
import { useDivisions } from "@/features/team/team-settings";
import { DraftRestore } from "@/components/ui/draft-restore";
import { useFormDraft } from "@/lib/drafts";

const RULES_KEY = liveKey("email", "rules");
const hourLabel = (h: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(2027, 0, 1, h));
const link = "text-link underline underline-offset-2";

function useNames() {
  const sites = useSites();
  const divisions = useDivisions();
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  return useMemo(
    () => ({
      sites: new Map((sites.data ?? []).map((s) => [s.id, s.name])),
      divisions: new Map((divisions.data ?? []).map((d) => [d.id, d.name])),
      providers: new Map((providers.data ?? []).map((p) => [p.id, p.name])),
    }),
    [sites.data, divisions.data, providers.data],
  );
}

export function AutomaticEmails({ templates, stats, onEdit }: { templates: EmailTemplate[] | undefined; stats: TemplateStats[] | undefined; onEdit: (templateId: string) => void }) {
  const rules = useQuery({ queryKey: RULES_KEY, queryFn: () => get<EmailRule[]>("/api/email/rules") });
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const names = useNames();
  const [editing, setEditing] = useState<EmailRule | "new" | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: RULES_KEY });
  const toggle = useMutation({
    mutationFn: (r: { id: string; enabled: boolean }) => patch<EmailRule>(`/api/email/rules/${r.id}`, { enabled: r.enabled }),
    onSuccess: (r) => toast(`${r.name} ${r.enabled ? "on" : "off"}.`),
    onSettled: refresh,
  });
  const duplicate = useMutation({ mutationFn: (id: string) => post<EmailRule>(`/api/email/rules/${id}/duplicate`), onSuccess: (r) => (refresh(), setEditing(r)) });
  const remove = useMutation({ mutationFn: (r: EmailRule) => del(`/api/email/rules/${r.id}`), onSuccess: (_d, r) => toast(`${r.name} deleted.`), onSettled: refresh });
  const restore = useMutation({ mutationFn: () => post<EmailRule[]>("/api/email/rules/restore-starters"), onSuccess: () => toast("Starter rules restored."), onSettled: refresh });

  if (!rules.data || !templates) return <Skeleton className="h-96" />;
  const tplName = new Map(templates.map((t) => [t.id, t.name]));
  const statsFor = (id: string) => stats?.find((s) => s.templateId === id);
  const missingStarters = STARTER_EMAIL_RULES.some((s) => !rules.data.some((r) => r.starterKey === s.key));

  return (
    <div className="space-y-group">
      <p className="text-muted-foreground max-w-reading text-sm">
        Roster sends these emails on its own when shifts change. Each one is a rule you can change: when it goes out, for which shifts, which email, and who gets it.
        Emails go from your Gmail once Google is connected; until then they wait in <Link className={link} to="/settings?page=email">Settings › Email</Link> for you to send.
      </p>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-stack">
          <div className="space-y-1">
            <CardTitle>Email rules</CardTitle>
            <CardDescription>The first eight are starter rules: the emails Roster has always sent. Change, copy or delete them, or add your own.</CardDescription>
          </div>
          <Button onClick={() => setEditing("new")}>
            <Plus /> New rule
          </Button>
        </CardHeader>
        <CardContent className="divide-y px-0">
          {rules.data.length === 0 && <p className="px-5 py-3 text-sm">No rules yet. Add one, or restore the starter rules.</p>}
          {rules.data.map((r) => {
            const st = statsFor(r.templateId);
            const name = tplName.get(r.templateId);
            return (
              <section key={r.id} className="flex items-start gap-group px-5 py-3" aria-labelledby={`rule-${r.id}`} data-testid="email-rule">
                <Switch className="mt-0.5" checked={r.enabled} onCheckedChange={(v) => toggle.mutate({ id: r.id, enabled: v })} aria-label={`${r.name} on`} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-stack">
                    <h3 id={`rule-${r.id}`} className="text-sm font-medium">
                      {r.name}
                    </h3>
                    {!r.enabled && <Badge variant="outline">Off</Badge>}
                    {!name && <Badge variant="warning">No email chosen</Badge>}
                  </div>
                  <p className="text-sm">{emailRuleSentence(r, name, names)}</p>
                  <p className="text-muted-foreground text-xs">{st?.lastSentAt ? `This email last went out ${formatRelative(st.lastSentAt)} · ${st.sentThisMonth} this month` : "This email hasn't gone out yet"}</p>
                </div>
                <div className="flex shrink-0 items-center gap-inner">
                  <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                    <PenLine /> Edit
                  </Button>
                  <Menu label={`More actions for ${r.name}`}>
                    {name && (
                      <MenuItem onSelect={() => onEdit(r.templateId)}>
                        <PenLine /> Edit the email's wording
                      </MenuItem>
                    )}
                    <MenuItem onSelect={() => duplicate.mutate(r.id)}>
                      <Copy /> Duplicate
                    </MenuItem>
                    <MenuItem
                      destructive
                      onSelect={async () =>
                        (await confirm({
                          title: `Delete “${r.name}”?`,
                          description: r.starterKey ? "You can bring starter rules back later with Restore starter rules." : "This can't be undone. Emails already sent aren't affected.",
                          confirmLabel: "Delete rule",
                          destructive: true,
                        })) && remove.mutate(r)
                      }
                    >
                      <Trash2 /> Delete
                    </MenuItem>
                  </Menu>
                </div>
              </section>
            );
          })}
          {missingStarters && (
            <div className="px-5 pt-3">
              <Button variant="ghost" size="sm" onClick={() => restore.mutate()} loading={restore.isPending}>
                <RotateCcw /> Restore starter rules
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <ReminderCard />

      <p className="text-muted-foreground text-sm">
        The provider's team is everyone under Team emails on a provider's page (office manager, medical assistants); add them on the{" "}
        <Link className={link} to="/providers">Providers</Link> page. Also automatic: the provider weekly preview and clinic contact notices, in{" "}
        <Link className={link} to="/settings?page=messaging">Settings › Messaging</Link>.
      </p>

      {editing && (
        <RuleEditor
          rule={editing === "new" ? null : editing}
          templates={templates}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            refresh();
            toast(`${r.name} saved.`);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** Shift reminders stay built in: they follow each site's local time the day before. */
function ReminderCard() {
  const status = useEmailStatus();
  const qc = useQueryClient();
  const toast = useToast();
  const saved = status.data?.settings;
  const save = useMutation({
    mutationFn: (s: EmailSettingsInput) => api<EmailSettingsInput>("/api/email/settings", { method: "PUT", body: JSON.stringify(s) }),
    onSuccess: () => toast("Shift reminders saved."),
    onSettled: () => void qc.invalidateQueries({ queryKey: liveKey("email", "status") }),
  });
  if (!saved) return <Skeleton className="h-24" />;
  const set = <K extends keyof EmailSettingsInput>(k: K, v: EmailSettingsInput[K]) => save.mutate({ ...saved, [k]: v });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Shift reminders</CardTitle>
        <CardDescription>Built in: each scribe on a shift gets a reminder at their personal email the day before.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-stack text-sm">
        <Switch checked={saved.shiftRemindersOn} onCheckedChange={(v) => set("shiftRemindersOn", v)} aria-label="Shift reminders on" />
        <span>Send from</span>
        <NativeSelect aria-label="Reminder hour" value={saved.reminderHour} disabled={!saved.shiftRemindersOn} onChange={(e) => set("reminderHour", Number(e.target.value))}>
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>
              {hourLabel(h)}
            </option>
          ))}
        </NativeSelect>
        <span className="text-muted-foreground">the day before, site time</span>
      </CardContent>
    </Card>
  );
}

const EMPTY: EmailRuleInput = {
  name: "",
  enabled: true,
  trigger: "shift_opened",
  daysBefore: null,
  shiftState: "any",
  conditions: { changedBy: "any", openReasons: [], siteIds: [], providerIds: [], divisionIds: [], withinDays: null, beyondDays: null, providerEmailedOpen: "any" },
  templateId: "",
  recipients: ["provider"],
  extraEmails: [],
  delayHours: 0,
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function RuleEditor({ rule, templates, onClose, onSaved }: { rule: EmailRule | null; templates: EmailTemplate[]; onClose: () => void; onSaved: (r: EmailRule) => void }) {
  const names = useNames();
  const sites = useSites();
  const divisions = useDivisions();
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const [form, setForm] = useState<EmailRuleInput>(() => {
    if (!rule) return EMPTY;
    const { id: _i, position: _p, starterKey: _s, updatedAt: _u, ...rest } = rule;
    return rest;
  });
  const [extra, setExtra] = useState(form.extraEmails.join(", "));
  // EVE7: a half-written new email rule is kept on this device.
  const draft = useFormDraft<{ form: EmailRuleInput; extra: string }>("email-rule", { form, extra }, { enabled: !rule });
  const set = <K extends keyof EmailRuleInput>(k: K, v: EmailRuleInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setC = <K extends keyof EmailRuleInput["conditions"]>(k: K, v: EmailRuleInput["conditions"][K]) => setForm((f) => ({ ...f, conditions: { ...f.conditions, [k]: v } }));
  const extraList = [...new Set(extra.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const badExtra = extraList.filter((e) => !EMAIL_RE.test(e));
  const input: EmailRuleInput = { ...form, extraEmails: extraList.filter((e) => EMAIL_RE.test(e)).slice(0, 10) };
  const problems = [
    !input.name.trim() && "Give the rule a name.",
    !input.templateId && "Choose the email to send.",
    !input.recipients.length && !input.extraEmails.length && "Choose who gets it.",
    badExtra.length > 0 && `Check ${badExtra.join(", ")}: that isn't an email address.`,
    input.trigger === "days_before" && input.daysBefore === null && "Say how many days before.",
  ].filter(Boolean) as string[];
  const save = useMutation({
    mutationFn: () => (rule ? patch<EmailRule>(`/api/email/rules/${rule.id}`, input) : post<EmailRule>("/api/email/rules", input)),
    onSuccess: (r) => {
      if (!rule) draft.clear();
      onSaved(r);
    },
  });
  const days = form.trigger === "days_before";
  const id = useId();
  const c = form.conditions;
  const extraCount = c.siteIds.length + c.providerIds.length + c.divisionIds.length + (c.withinDays ? 1 : 0) + (c.beyondDays ? 1 : 0);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby={`${id}-title`} fullScreenOnPhone className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle id={`${id}-title`}>{rule ? `Edit “${rule.name}”` : "New email rule"}</DialogTitle>
        <DialogDescription>{emailRuleSentence(input, templates.find((t) => t.id === input.templateId)?.name, names)}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        {!rule && draft.saved && (
          <DraftRestore
            what="email rule"
            onRestore={() => {
              const d = draft.restore();
              setForm(d.form);
              setExtra(d.extra);
            }}
            onDiscard={draft.discard}
          />
        )}
        <form
          id={`${id}-form`}
          className="grid gap-group"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problems.length) save.mutate();
          }}
        >
          <Field label="Name">
            <Input value={form.name} maxLength={80} placeholder="e.g. Tell the office manager about call-outs" onChange={(e) => set("name", e.target.value)} />
          </Field>

          <fieldset className="grid gap-stack">
            <legend className="mb-1 text-sm font-semibold">When</legend>
            <Field label="This happens" hint={EMAIL_RULE_TRIGGER_HINT[form.trigger]}>
              <NativeSelect className="w-full" value={form.trigger} onChange={(e) => set("trigger", e.target.value as EmailRuleInput["trigger"])}>
                {EMAIL_RULE_TRIGGERS.map((t) => (
                  <option key={t} value={t}>
                    {EMAIL_RULE_TRIGGER_LABEL[t]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {days && (
              <div className="grid grid-cols-2 gap-stack">
                <Field label="Days before the shift">
                  <Input type="number" min={0} max={120} value={form.daysBefore ?? ""} onChange={(e) => set("daysBefore", e.target.value === "" ? null : Math.max(0, Math.min(120, Number(e.target.value))))} />
                </Field>
                <Field label="For">
                  <NativeSelect className="w-full" value={form.shiftState} onChange={(e) => set("shiftState", e.target.value as EmailRuleInput["shiftState"])}>
                    <option value="any">Every shift</option>
                    <option value="open">Shifts that are still open</option>
                    <option value="filled">Shifts that have a scribe</option>
                  </NativeSelect>
                </Field>
              </div>
            )}
          </fieldset>

          <fieldset className="grid gap-stack">
            <legend className="mb-1 text-sm font-semibold">Only if</legend>
            <div className="grid gap-stack sm:grid-cols-2">
              {!days && (
                <Field label="How it changed">
                  <NativeSelect className="w-full" value={c.changedBy} onChange={(e) => setC("changedBy", e.target.value as EmailRuleInput["conditions"]["changedBy"])}>
                    <option value="any">Any way</option>
                    <option value="pickup">A scribe picked it up in the portal</option>
                    <option value="not_pickup">Anything but a portal pickup</option>
                  </NativeSelect>
                </Field>
              )}
              <Field label="The provider was told it's open">
                <NativeSelect className="w-full" value={c.providerEmailedOpen} onChange={(e) => setC("providerEmailedOpen", e.target.value as EmailRuleInput["conditions"]["providerEmailedOpen"])}>
                  <option value="any">Doesn't matter</option>
                  <option value="yes">Yes, they were emailed it's open</option>
                  <option value="no">No, they weren't</option>
                </NativeSelect>
              </Field>
            </div>
            <CheckGroup
              legend="Why it's open"
              hint="None ticked = any reason."
              options={OPEN_REASONS.map((r) => ({ value: r, label: OPEN_REASON_LABEL[r] }))}
              value={c.openReasons}
              onChange={(v) => setC("openReasons", v as OpenReason[])}
            />
            <details className="rounded-card border px-3 py-2" open={extraCount > 0}>
              <summary className="cursor-pointer text-sm font-medium">More conditions{extraCount ? ` (${extraCount})` : ""}: sites, providers, divisions, how far ahead</summary>
              <div className="mt-3 grid gap-stack">
                <div className="grid grid-cols-2 gap-stack">
                  <Field label="Only shifts within (days)" optional>
                    <Input type="number" min={1} max={365} value={c.withinDays ?? ""} onChange={(e) => setC("withinDays", e.target.value ? Number(e.target.value) : null)} />
                  </Field>
                  <Field label="Only shifts at least (days) away" optional>
                    <Input type="number" min={1} max={365} value={c.beyondDays ?? ""} onChange={(e) => setC("beyondDays", e.target.value ? Number(e.target.value) : null)} />
                  </Field>
                </div>
                <CheckGroup legend="Sites" hint="None ticked = every site." scroll options={(sites.data ?? []).map((s) => ({ value: s.id, label: s.name }))} value={c.siteIds} onChange={(v) => setC("siteIds", v)} />
                <CheckGroup legend="Divisions" hint="The provider's division. None ticked = every division." scroll options={(divisions.data ?? []).map((d) => ({ value: d.id, label: d.name }))} value={c.divisionIds} onChange={(v) => setC("divisionIds", v)} />
                <CheckGroup legend="Providers" hint="None ticked = every provider." scroll options={(providers.data ?? []).map((p) => ({ value: p.id, label: p.name }))} value={c.providerIds} onChange={(v) => setC("providerIds", v)} />
              </div>
            </details>
          </fieldset>

          <fieldset className="grid gap-stack">
            <legend className="mb-1 text-sm font-semibold">Send</legend>
            <Field label="Email" hint="Write a new one on the Templates tab; it shows up here.">
              <NativeSelect className="w-full" value={form.templateId} onChange={(e) => set("templateId", e.target.value)}>
                <option value="">Choose an email…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <CheckGroup
              legend="To"
              options={EMAIL_RULE_RECIPIENTS.filter((r) => !(days && r === "old_scribe")).map((r) => ({ value: r, label: EMAIL_RULE_RECIPIENT_LABEL[r] }))}
              value={form.recipients}
              onChange={(v) => set("recipients", v as EmailRuleRecipient[])}
            />
            <Field label="Also send to" optional hint="Any other addresses, separated by commas." error={badExtra.length ? `Check ${badExtra.join(", ")}: that isn't an email address.` : undefined}>
              <Input value={extra} placeholder="regional.manager@example.com" onChange={(e) => setExtra(e.target.value)} />
            </Field>
            {!days && (
              <Field label="Timing">
                <NativeSelect className="w-full" value={form.delayHours} onChange={(e) => set("delayHours", Number(e.target.value))}>
                  <option value={0}>Right away</option>
                  {[1, 2, 4, 8, 12, 24, 48].map((h) => (
                    <option key={h} value={h}>
                      {h} {h === 1 ? "hour" : "hours"} later, if it still applies
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
          </fieldset>
        </form>
        <TestPanel input={input} />
      </DialogBody>
      <DialogFooter>
        {problems.length > 0 && <p className="text-muted-foreground mr-auto text-sm">{problems[0]}</p>}
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={`${id}-form`} disabled={problems.length > 0} loading={save.isPending}>
          Save rule
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function CheckGroup({ legend, hint, options, value, onChange, scroll }: { legend: string; hint?: string; options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; scroll?: boolean }) {
  const id = useId();
  return (
    <fieldset aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
      <div className={scroll ? "mt-1 grid max-h-40 gap-x-group gap-y-2 overflow-y-auto sm:grid-cols-2" : "mt-1 flex flex-wrap gap-x-group gap-y-2"}>
        {options.length === 0 && <span className="text-muted-foreground text-sm">None yet.</span>}
        {options.map((o) => (
          <label key={o.value} className="flex min-h-7 items-center gap-stack text-sm">
            <Checkbox checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface ShiftOption {
  id: string;
  label: string;
}

/** Test rule: pick a shift and see who would get what, or why the rule wouldn't send. Nothing is sent. */
function TestPanel({ input }: { input: EmailRuleInput }) {
  const shifts = useQuery({ queryKey: liveKey("shift", "email-options"), queryFn: () => get<ShiftOption[]>("/api/email/shift-options") });
  const [shiftId, setShiftId] = useState("");
  useEffect(() => {
    if (!shiftId && shifts.data?.[0]) setShiftId(shifts.data[0].id);
  }, [shifts.data, shiftId]);
  const test = useMutation({ mutationFn: () => post<EmailRuleTestResult>("/api/email/rules/test", { rule: input, shiftId }) });
  const res = test.data;
  return (
    <section className="mt-group space-y-stack rounded-card border p-3" aria-label="Test this rule">
      <div className="flex flex-wrap items-end gap-stack">
        <Field label="Test with a shift" className="min-w-0 flex-1" hint="Shows what this rule would send if it happened to this shift now. Nothing is sent.">
          <NativeSelect className="w-full" value={shiftId} onChange={(e) => setShiftId(e.target.value)} data-no-dirty>
            {(shifts.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Button type="button" variant="outline" onClick={() => test.mutate()} disabled={!shiftId || !input.templateId} loading={test.isPending}>
          <FlaskConical /> Test rule
        </Button>
      </div>
      {res && (
        <div className="space-y-stack" role="status">
          {res.matches ? (
            <Alert>
              <AlertDescription>It would send {res.emails.length === 1 ? "this email" : `these ${res.emails.length} emails`}.</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="warning">
              <AlertDescription>
                <span>
                  It wouldn't send for this shift: {res.blockedBy.join(" ")}
                  {res.emails.length > 0 && " If it did, this is what would go out:"}
                </span>
              </AlertDescription>
            </Alert>
          )}
          {res.emails.map((e) => (
            <EmailPreview key={e.to} who={e.who} to={e.toName ? `${e.toName} <${e.to}>` : e.to} subject={e.subject} body={e.body} />
          ))}
        </div>
      )}
    </section>
  );
}

function EmailPreview({ who, to, subject, body }: { who: string; to: ReactNode; subject: string; body: string }) {
  return (
    <details className="rounded-card border px-3 py-2 text-sm">
      <summary className="cursor-pointer">
        <span className="font-medium">{who}</span> · {to}
      </summary>
      <div className="mt-2 font-medium">{subject}</div>
      <pre className="text-muted-foreground mt-1 font-sans whitespace-pre-wrap">{body}</pre>
    </details>
  );
}
