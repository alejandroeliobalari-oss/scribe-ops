/**
 * Org-wide numbers and choices that used to be fixed in code (docs/adr/0052). Ale asked
 * (2026-12-19) that every default a build thread picked "so the work didn't stop" can be changed
 * in Settings. Each entry says which Settings page and card shows it, its label, its default and
 * its limits; the API stores only the values someone changed (org_tunables, one row per key), and
 * `resolveTunables()` fills in the rest. Add a new one here, show its card on a Settings page, and
 * read it with `getTunables()` on the API or `useTunables()` in the web app.
 */
import { z } from "zod";

export type TunableKind = "int" | "decimal" | "hour" | "choice";

export interface TunableField {
  key: string;
  /** Settings page id (SETTINGS_INDEX). */
  page: string;
  /** Card id within the page (TUNABLE_CARDS). */
  card: string;
  label: string;
  hint?: string;
  kind: TunableKind;
  default: number | string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  choices?: { value: string; label: string }[];
}

export interface TunableCard {
  id: string;
  page: string;
  title: string;
  description: string;
}

export const TUNABLE_CARDS: TunableCard[] = [
  { id: "time-format", page: "schedule", title: "Time format", description: "How times are written across Roster, the portal and emails' pages." },
  { id: "client-health", page: "clients", title: "Client health score", description: "Every client starts at 100. Each part can take off up to its points." },
  { id: "client-health-limits", page: "clients", title: "When client health starts to drop", description: "Where each part starts costing points." },
  { id: "client-risk", page: "clients", title: "Staffing risk and client reminders", description: "What counts as a staffing risk, and when client reminders go out." },
  { id: "client-tools", page: "clients", title: "Client logins", description: "The monthly client email, the satisfaction question and client requests." },
  { id: "leadership", page: "people", title: "Leadership tools", description: "Division goals, new scribe check-ins and provider preference summaries." },
  { id: "portal-round3", page: "portal", title: "Pick up, check-out and shout-outs", description: "How the For you order ranks shifts, how long check-out asks, and thank-you limits." },
  { id: "follow-up", page: "messaging", title: "Daily email, snooze and changes", description: "When the daily email goes out, snooze times and how far back changes are marked." },
  { id: "menu", page: "team", title: "Menu", description: "When rarely opened menu entries move to Less used." },
];

const per100 = "per 100 shifts";

export const TUNABLE_FIELDS = [
  // #56: Ale chose full times everywhere (2026-12-19).
  {
    key: "time.style",
    page: "schedule",
    card: "time-format",
    label: "Write times as",
    kind: "choice",
    default: "full",
    choices: [
      { value: "full", label: "8:00 AM to 5:00 PM everywhere" },
      { value: "short_chips", label: "Short on calendar chips (8 AM–5 PM), full elsewhere" },
    ],
  },
  // Client health (SAM1, docs/adr/0045, issue #83).
  { key: "health.weight.coverage", page: "clients", card: "client-health", label: "Coverage against the commitment", kind: "int", default: 25, min: 0, max: 100, unit: "points" },
  { key: "health.weight.concerns", page: "clients", card: "client-health", label: "Open and overdue concerns", kind: "int", default: 15, min: 0, max: 100, unit: "points" },
  { key: "health.weight.callOuts", page: "clients", card: "client-health", label: "Call-outs", kind: "int", default: 15, min: 0, max: 100, unit: "points" },
  { key: "health.weight.staffing", page: "clients", card: "client-health", label: "Staffing risks", kind: "int", default: 15, min: 0, max: 100, unit: "points" },
  { key: "health.weight.timeToFill", page: "clients", card: "client-health", label: "Time to fill open shifts", kind: "int", default: 10, min: 0, max: 100, unit: "points" },
  { key: "health.weight.cancellations", page: "clients", card: "client-health", label: "Short-notice provider cancellations", kind: "int", default: 10, min: 0, max: 100, unit: "points" },
  { key: "health.weight.satisfaction", page: "clients", card: "client-health", label: "Client satisfaction", kind: "int", default: 10, min: 0, max: 100, unit: "points" },
  { key: "health.green", page: "clients", card: "client-health", label: "Healthy from", kind: "int", default: 80, min: 1, max: 100, unit: "points" },
  { key: "health.amber", page: "clients", card: "client-health", label: "Needs a look from", kind: "int", default: 60, min: 0, max: 99, unit: "points" },
  { key: "health.coverageTarget", page: "clients", card: "client-health-limits", label: "Coverage target without a commitment", kind: "int", default: 95, min: 50, max: 100, unit: "%" },
  { key: "health.coverageGap", page: "clients", card: "client-health-limits", label: "Coverage costs all its points this far under target", kind: "int", default: 20, min: 1, max: 100, unit: "points" },
  { key: "health.callOutOk", page: "clients", card: "client-health-limits", label: "Call-outs count from", kind: "decimal", default: 3, min: 0, max: 50, step: 0.5, unit: per100 },
  { key: "health.callOutBad", page: "clients", card: "client-health-limits", label: "Call-outs cost all their points at", kind: "decimal", default: 10, min: 1, max: 100, step: 0.5, unit: per100 },
  { key: "health.fillOkHours", page: "clients", card: "client-health-limits", label: "Open shifts count from", kind: "int", default: 24, min: 1, max: 336, unit: "hours to fill" },
  { key: "health.fillBadHours", page: "clients", card: "client-health-limits", label: "Open shifts cost all their points at", kind: "int", default: 72, min: 2, max: 720, unit: "hours to fill" },
  { key: "health.cancelOk", page: "clients", card: "client-health-limits", label: "Provider cancellations count from", kind: "decimal", default: 2, min: 0, max: 50, step: 0.5, unit: per100 },
  { key: "health.cancelBad", page: "clients", card: "client-health-limits", label: "Provider cancellations cost all their points at", kind: "decimal", default: 10, min: 1, max: 100, step: 0.5, unit: per100 },
  { key: "health.concernOpen", page: "clients", card: "client-health-limits", label: "Each open concern costs", kind: "int", default: 5, min: 0, max: 50, unit: "points" },
  { key: "health.concernOverdue", page: "clients", card: "client-health-limits", label: "Each overdue concern costs", kind: "int", default: 10, min: 0, max: 50, unit: "more points" },
  { key: "health.staffingEach", page: "clients", card: "client-health-limits", label: "Each staffing risk costs", kind: "int", default: 5, min: 0, max: 50, unit: "points" },
  { key: "health.satisfactionOk", page: "clients", card: "client-health-limits", label: "Satisfaction is fine from", kind: "decimal", default: 4.5, min: 1, max: 5, step: 0.1, unit: "out of 5" },
  { key: "health.satisfactionBad", page: "clients", card: "client-health-limits", label: "Satisfaction costs all its points at", kind: "decimal", default: 2.5, min: 1, max: 5, step: 0.1, unit: "out of 5" },
  // Staffing risk and reminders (SAM6, SAM7).
  { key: "risk.leavingDays", page: "clients", card: "client-risk", label: "A regular scribe leaving counts as a risk within", kind: "int", default: 60, min: 7, max: 365, unit: "days" },
  { key: "risk.knowsProviderDays", page: "clients", card: "client-risk", label: "A scribe knows a provider if they worked with them in the last", kind: "int", default: 180, min: 30, max: 730, unit: "days" },
  { key: "client.concernDueDays", page: "clients", card: "client-risk", label: "New concerns are due in", kind: "int", default: 7, min: 1, max: 60, unit: "days" },
  { key: "client.dateReminderFirst", page: "clients", card: "client-risk", label: "First renewal and review reminder", kind: "int", default: 60, min: 1, max: 365, unit: "days before" },
  { key: "client.dateReminderSecond", page: "clients", card: "client-risk", label: "Second renewal and review reminder", kind: "int", default: 14, min: 0, max: 365, unit: "days before", hint: "0 turns the second reminder off." },
  // Client tools (CLI, docs/adr/0046, issue #92).
  { key: "client.monthlyEmailDay", page: "clients", card: "client-tools", label: "Draft the monthly client email on day", kind: "int", default: 2, min: 1, max: 28, unit: "of the month" },
  { key: "client.satisfactionFirstAskDays", page: "clients", card: "client-tools", label: "First ask how happy a client is after", kind: "int", default: 7, min: 0, max: 90, unit: "days", hint: "Counted from the login's welcome." },
  { key: "client.satisfactionAlertAt", page: "clients", card: "client-tools", label: "Tell the account manager about ratings at or below", kind: "int", default: 3, min: 1, max: 5, unit: "out of 5", hint: "Any comment is passed on too." },
  { key: "client.requestDueDays", page: "clients", card: "client-tools", label: "Client requests are due in", kind: "int", default: 2, min: 1, max: 30, unit: "days" },
  // Leadership (docs/adr/0048, issue #94).
  { key: "lead.closePoints", page: "people", card: "leadership", label: "A fill rate goal is Close within", kind: "int", default: 5, min: 0, max: 50, unit: "points" },
  { key: "lead.closePercent", page: "people", card: "leadership", label: "A count goal is Close up to", kind: "int", default: 25, min: 0, max: 200, unit: "% over" },
  { key: "lead.checkInGraceDays", page: "people", card: "leadership", label: "Still make a missed check-in up to", kind: "int", default: 7, min: 1, max: 60, unit: "days late" },
  { key: "lead.preferencePoints", page: "people", card: "leadership", label: "Key points in a provider preference summary", kind: "int", default: 5, min: 1, max: 10, unit: "points" },
  // Scribe portal round three (issue #82).
  { key: "portal.checkOutHours", page: "portal", card: "portal-round3", label: "Ask \"How did your shift go?\" for", kind: "int", default: 24, min: 1, max: 168, unit: "hours after a shift" },
  { key: "portal.shoutOutsPerDay", page: "portal", card: "portal-round3", label: "Shout-outs a scribe can send a day", kind: "int", default: 5, min: 1, max: 50, unit: "a day" },
  { key: "portal.nearMiles", page: "portal", card: "portal-round3", label: "For you: near home within", kind: "int", default: 10, min: 1, max: 200, unit: "miles" },
  { key: "portal.fairlyNearMiles", page: "portal", card: "portal-round3", label: "For you: fairly near home within", kind: "int", default: 25, min: 1, max: 300, unit: "miles" },
  // Notifications and follow-up (issue #86).
  { key: "notify.digestHour", page: "messaging", card: "follow-up", label: "Send the daily email at (Eastern)", kind: "hour", default: 7 },
  { key: "notify.snoozeMorningHour", page: "messaging", card: "follow-up", label: "Snoozed items come back at", kind: "hour", default: 8, hint: "For tomorrow and next Monday." },
  { key: "notify.snoozeMaxDays", page: "messaging", card: "follow-up", label: "Snooze at most", kind: "int", default: 31, min: 1, max: 90, unit: "days" },
  { key: "notify.changedDays", page: "messaging", card: "follow-up", label: "Mark changes since you last looked, up to", kind: "int", default: 14, min: 1, max: 60, unit: "days back" },
  // Menu (issue #96).
  { key: "menu.lessUsedDays", page: "team", card: "menu", label: "Move entries nobody opened to Less used after", kind: "int", default: 30, min: 7, max: 180, unit: "days" },
] as const satisfies readonly TunableField[];

export type TunableKey = (typeof TUNABLE_FIELDS)[number]["key"];
type ValueOf<K extends TunableKey> = Extract<(typeof TUNABLE_FIELDS)[number], { key: K }>["default"] extends number ? number : string;
export type Tunables = { [K in TunableKey]: ValueOf<K> };

const FIELD = new Map<string, TunableField>(TUNABLE_FIELDS.map((f) => [f.key, f as TunableField]));
export const tunableField = (key: string): TunableField | undefined => FIELD.get(key);

export const DEFAULT_TUNABLES = Object.fromEntries(TUNABLE_FIELDS.map((f) => [f.key, f.default])) as Tunables;

/** One stored value made safe: unknown keys dropped, numbers clamped, choices checked. */
export function cleanTunable(key: string, value: unknown): number | string | undefined {
  const f = FIELD.get(key);
  if (!f) return undefined;
  if (f.kind === "choice") return typeof value === "string" && f.choices?.some((c) => c.value === value) ? value : undefined;
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return undefined;
  const lo = f.kind === "hour" ? 0 : (f.min ?? -Infinity);
  const hi = f.kind === "hour" ? 23 : (f.max ?? Infinity);
  const v = Math.min(hi, Math.max(lo, n));
  return f.kind === "decimal" ? Math.round(v * 100) / 100 : Math.round(v);
}

/** Every value: what was saved where valid, the default otherwise. */
export function resolveTunables(stored: Record<string, unknown> | null | undefined): Tunables {
  const out: Record<string, number | string> = { ...DEFAULT_TUNABLES };
  for (const [k, v] of Object.entries(stored ?? {})) {
    const c = cleanTunable(k, v);
    if (c !== undefined) out[k] = c;
  }
  return out as Tunables;
}

/** Values that disagree with each other, with the card each belongs on. */
export function tunableProblems(t: Tunables): { card: string; message: string }[] {
  const p: { card: string; message: string }[] = [];
  const add = (card: string, message: string) => p.push({ card, message });
  if (t["health.amber"] >= t["health.green"]) add("client-health", '"Needs a look from" must be lower than "Healthy from".');
  if (t["health.callOutBad"] <= t["health.callOutOk"]) add("client-health-limits", "Call-outs must cost all their points above where they start counting.");
  if (t["health.fillBadHours"] <= t["health.fillOkHours"]) add("client-health-limits", "Open shifts must cost all their points above where they start counting.");
  if (t["health.cancelBad"] <= t["health.cancelOk"]) add("client-health-limits", "Provider cancellations must cost all their points above where they start counting.");
  if (t["health.satisfactionBad"] >= t["health.satisfactionOk"]) add("client-health-limits", "Satisfaction must cost all its points below where it is fine.");
  if (t["portal.fairlyNearMiles"] < t["portal.nearMiles"]) add("portal-round3", '"Fairly near home" must be at least "near home".');
  if (t["client.dateReminderSecond"] >= t["client.dateReminderFirst"]) add("client-risk", "The second renewal and review reminder must come after the first (fewer days before).");
  return p;
}

/** PUT /api/tunables: only the values to change; keys must exist. */
export const TunablesInput = z.record(z.string(), z.union([z.number(), z.string()])).refine((r) => Object.keys(r).every((k) => FIELD.has(k)), { message: "unknown_setting" });
export type TunablesInput = z.infer<typeof TunablesInput>;

/** Field labels and card titles for a Settings page, for settings search (EVE6). */
export function tunableTerms(page: string): string[] {
  return [...TUNABLE_CARDS.filter((c) => c.page === page).map((c) => c.title), ...TUNABLE_FIELDS.filter((f) => f.page === page).map((f) => f.label)];
}
