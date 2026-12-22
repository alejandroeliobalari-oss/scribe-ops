/**
 * Owned by workstream: AI assistant. Turns one email from a known Provider or Scribe
 * into 0..n Suggestions with Workers AI (JSON mode), then validates every one with Zod.
 * The model never chooses who a Suggestion is about: scribeId/providerId come from the
 * matched sender, and shift ids must be ones we listed in the prompt.
 */
import { z } from "zod";
import { SuggestionPayload, emailMatchesDomains } from "@scribe-ops/shared";
import { cleanOutput, prepareBody } from "./scrub";

/** Instruction model with JSON mode on Workers AI (developers.cloudflare.com/workers-ai/features/json-mode). */
export const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/** The slice of the Workers AI binding we use; lets tests pass a fake. */
export interface AiRunner {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface ShiftRef {
  id: string;
  label: string;
}

export type Sender =
  | {
      type: "scribe";
      scribeId: string;
      name: string;
      lastDayAvailable: string | null;
      /** The Scribe's own upcoming assigned Shifts (for drop requests). */
      myShifts: ShiftRef[];
      /** Open Shifts at Sites the Scribe is trained for (for shift requests). */
      openShifts: ShiftRef[];
      ldaRequestSentRecently: boolean;
    }
  | {
      type: "provider";
      providerId: string;
      name: string;
      email: string | null;
      phone: string | null;
      upcomingShifts: ShiftRef[];
      /** Set when "Read clinic schedule emails" (AI3) is on: where they work and their current Regular Schedules. */
      schedule?: { sites: { id: string; name: string }[]; patterns: ShiftRef[] };
    };

export interface EmailInput {
  subject: string;
  body: string;
  receivedAt: string;
  today: string;
}

export interface Draft {
  summary: string;
  rationale?: string;
  confidence: number;
  payload: SuggestionPayload;
  scribeId: string | null;
  providerId: string | null;
}

const KINDS_FOR = {
  scribe: ["lda_update", "drop_request", "shift_request", "create_task"],
  provider: ["create_task", "provider_contact_update", "preference_note", "new_scribe"],
} as const;

/** The kinds the model may propose for this sender (schedule_change only with AI3 on). */
function kindsFor(sender: Sender): readonly string[] {
  return sender.type === "provider" && sender.schedule ? [...KINDS_FOR.provider, "schedule_change"] : KINDS_FOR[sender.type];
}

/** What we ask the model for: flat and forgiving, so small models manage it. */
const RawSuggestion = z.object({
  kind: z.string(),
  summary: z.string().optional(),
  rationale: z.string().optional(),
  confidence: z.coerce.number().optional(),
  lastDayAvailable: z.string().nullable().optional(),
  notLeaving: z.boolean().optional(),
  shiftId: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  isCallOut: z.boolean().optional(),
  taskTitle: z.string().nullable().optional(),
  taskDetails: z.string().nullable().optional(),
  taskDueDate: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  newScribeName: z.string().nullable().optional(),
  newScribeWorkEmail: z.string().nullable().optional(),
  newScribePersonalEmail: z.string().nullable().optional(),
  newScribeStartDate: z.string().nullable().optional(),
  siteId: z.string().nullable().optional(),
  weekdays: z.array(z.coerce.number()).nullable().optional(),
  startTime: z.string().nullable().optional(),
  endTime: z.string().nullable().optional(),
  validFrom: z.string().nullable().optional(),
  replacesPatternId: z.string().nullable().optional(),
});
type RawSuggestion = z.infer<typeof RawSuggestion>;

const str = { type: "string" } as const;
const JSON_SCHEMA = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      // Without this the model returns an empty list for every email; "none" is its way to say nothing is needed.
      minItems: 1,
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...new Set([...KINDS_FOR.scribe, ...KINDS_FOR.provider]), "schedule_change", "none"] },
          summary: str,
          rationale: str,
          confidence: { type: "integer" },
          lastDayAvailable: str,
          notLeaving: { type: "boolean" },
          shiftId: str,
          reason: str,
          isCallOut: { type: "boolean" },
          taskTitle: str,
          taskDetails: str,
          taskDueDate: str,
          email: str,
          phone: str,
          note: str,
          newScribeName: str,
          newScribeWorkEmail: str,
          newScribePersonalEmail: str,
          newScribeStartDate: str,
          siteId: str,
          weekdays: { type: "array", items: { type: "integer" } },
          startTime: str,
          endTime: str,
          validFrom: str,
          replacesPatternId: str,
        },
        required: ["kind", "summary", "confidence"],
      },
    },
  },
  required: ["suggestions"],
} as const;

function shiftList(shifts: ShiftRef[]): string {
  return shifts.length ? shifts.map((s) => `- ${s.id}: ${s.label}`).join("\n") : "(none)";
}

export function buildPrompt(sender: Sender, email: EmailInput, workDomains: readonly string[] | null = null): { system: string; user: string } {
  const kinds = kindsFor(sender);
  const common = `You help the Admin of a team of medical scribes triage email. Read one email and propose changes as JSON.
Rules:
- Only propose these kinds: ${kinds.join(", ")}. When the email needs nothing (thanks, FYI, newsletters, scheduling chatter already handled), return exactly one suggestion with kind "none".
- NEVER include patient information: no patient names, dates of birth, record numbers, diagnoses, rooms or anything that identifies a patient. Refer to "a patient" if needed.
- summary: one short line (max 120 chars) in plain English, e.g. "Sam Rivera confirms LDA of 2027-03-14".
- rationale: max 160 chars on why, quoting at most a short phrase of the email.
- confidence: 0-100, how sure you are this change is what the sender wants.
- Dates are YYYY-MM-DD. Today is ${email.today}. Resolve relative dates ("next Friday") from the email's date ${email.receivedAt.slice(0, 10)}.
- shiftId must be copied exactly from a list below; never invent ids. If no listed shift fits, do not propose a shift kind; propose create_task instead.
- At most one suggestion per kind.`;

  const who =
    sender.type === "scribe"
      ? `The sender is Scribe ${sender.name}. Current Last Day Available (LDA, their last day before leaving the company): ${sender.lastDayAvailable ?? "not set"}.${
          sender.ldaRequestSentRecently ? " We recently emailed them asking to confirm or update their LDA, so this may be the reply." : ""
        }
Kinds:
- lda_update: they state or change their last day available. Set lastDayAvailable. If they say they are not leaving / are staying, set notLeaving true. If they only confirm the current LDA, still propose it with that date.
- drop_request: they ask to be taken off one of their shifts (isCallOut true if it is for today or they are sick/cannot come today). Set shiftId and a short reason without health details.
- shift_request: they ask to pick up one of the open shifts. Set shiftId.
- create_task: anything else the Admin must do (taskTitle, optional taskDetails, optional taskDueDate).
Their upcoming shifts:
${shiftList(sender.myShifts)}
Open shifts they could pick up:
${shiftList(sender.openShifts)}`
      : `The sender is Provider ${sender.name} (email ${sender.email ?? "unknown"}, phone ${sender.phone ?? "unknown"}).
Kinds:
- create_task: they ask the Admin for something (coverage, a change, a call back, paperwork). taskTitle is an imperative line like "Find a scribe for Dr. Lin on 2027-01-12"; taskDetails optional; taskDueDate if a deadline is stated; shiftId if one listed shift is clearly meant.
- provider_contact_update: they give a new email or phone for themselves. Set email and/or phone.
- preference_note: they describe how they like their scribe to work (templates, charting habits, arrival time). note is a short instruction, no patient info.
- new_scribe: they introduce a new scribe joining the team. Set newScribeName, newScribeWorkEmail (${workDomains?.length ? `must end ${workDomains.map((d) => `@${d}`).join(" or ")}, else omit the suggestion` : "their email at the company; omit the suggestion if none is given"}), newScribePersonalEmail, newScribeStartDate if given.
Their upcoming shifts:
${shiftList(sender.upcomingShifts)}${
          sender.schedule
            ? `
- schedule_change: the email gives a new or changed REGULAR weekly schedule (the days and hours they normally work from a date on), not a one-off change. Set siteId (copy from the sites list), weekdays (0 = Sunday ... 6 = Saturday), startTime and endTime as HH:MM 24-hour, validFrom (first day it applies; if not stated, the next Monday after today), and replacesPatternId when it replaces one of their current regular schedules below. If the email lists several sites or time blocks, propose the main one and mention the rest in a create_task. One-off changes are create_task.
Sites they work at:
${sender.schedule.sites.map((x) => `- ${x.id}: ${x.name}`).join("\n") || "(none)"}
Their current regular schedules:
${shiftList(sender.schedule.patterns)}`
            : ""
        }`;

  const user = `Subject: ${prepareBody(email.subject).slice(0, 300)}

${prepareBody(email.body)}`;
  return { system: `${common}\n\n${who}`, user };
}

/** Workers AI JSON mode returns `response` as an object; older paths return a JSON string. */
export function readResponse(out: unknown): unknown {
  const r = (out as { response?: unknown } | null)?.response;
  if (typeof r === "string") {
    const m = r.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  }
  return r ?? null;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const dateOrUndef = (d: string | null | undefined) => (d && isoDate.test(d) ? d : undefined);

/** Maps one raw model suggestion to a validated Draft, or null when it doesn't hold up. */
export function toDraft(raw: RawSuggestion, sender: Sender, workDomains: readonly string[] | null): Draft | null {
  const kinds = kindsFor(sender);
  if (!kinds.includes(raw.kind)) return null;
  const summary = cleanOutput(raw.summary, 140);
  if (!summary) return null;
  const confidence = Math.max(0, Math.min(100, Math.round(raw.confidence ?? 50)));
  const rationale = cleanOutput(raw.rationale, 200);
  const base = { summary, rationale, confidence };

  let candidate: unknown;
  if (sender.type === "scribe") {
    const ids = (list: ShiftRef[]) => new Set(list.map((s) => s.id));
    switch (raw.kind) {
      case "lda_update": {
        const lda = raw.notLeaving ? null : dateOrUndef(raw.lastDayAvailable);
        if (lda === undefined) return null;
        candidate = { kind: "lda_update", scribeId: sender.scribeId, lastDayAvailable: lda };
        break;
      }
      case "drop_request":
        if (!raw.shiftId || !ids(sender.myShifts).has(raw.shiftId)) return null;
        candidate = {
          kind: "drop_request",
          shiftId: raw.shiftId,
          scribeId: sender.scribeId,
          reason: cleanOutput(raw.reason, 140),
          isCallOut: raw.isCallOut ?? false,
        };
        break;
      case "shift_request":
        if (!raw.shiftId || !ids(sender.openShifts).has(raw.shiftId)) return null;
        candidate = { kind: "shift_request", shiftId: raw.shiftId, scribeId: sender.scribeId };
        break;
      case "create_task":
        candidate = taskPayload(raw, { scribeId: sender.scribeId }, [...sender.myShifts, ...sender.openShifts]);
        break;
    }
    const parsed = SuggestionPayload.safeParse(candidate);
    return parsed.success ? { ...base, payload: parsed.data, scribeId: sender.scribeId, providerId: null } : null;
  }

  switch (raw.kind) {
    case "create_task":
      candidate = taskPayload(raw, { providerId: sender.providerId }, sender.upcomingShifts);
      break;
    case "schedule_change":
      candidate = schedulePayload(raw, sender);
      break;
    case "provider_contact_update": {
      const email = raw.email?.trim().toLowerCase() || undefined;
      const phone = raw.phone?.trim() || undefined;
      const changed = (email && email !== sender.email?.toLowerCase()) || (phone && phone !== sender.phone);
      if (!changed) return null;
      candidate = { kind: "provider_contact_update", providerId: sender.providerId, email, phone };
      break;
    }
    case "preference_note": {
      const note = cleanOutput(raw.note, 500);
      if (!note) return null;
      candidate = { kind: "preference_note", providerId: sender.providerId, note };
      break;
    }
    case "new_scribe": {
      const workEmail = raw.newScribeWorkEmail?.trim().toLowerCase();
      if (!raw.newScribeName || !workEmail || !emailMatchesDomains(workEmail, workDomains)) return null;
      candidate = {
        kind: "new_scribe",
        scribe: {
          name: raw.newScribeName.trim(),
          workEmail,
          personalEmail: raw.newScribePersonalEmail?.trim().toLowerCase() || undefined,
          startDate: dateOrUndef(raw.newScribeStartDate),
        },
      };
      break;
    }
  }
  const parsed = SuggestionPayload.safeParse(candidate);
  return parsed.success ? { ...base, payload: parsed.data, scribeId: null, providerId: sender.providerId } : null;
}

const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A Regular Schedule the email describes (AI3), checked against the Provider's own sites and schedules. */
function schedulePayload(raw: RawSuggestion, sender: Extract<Sender, { type: "provider" }>) {
  const sched = sender.schedule;
  if (!sched) return null;
  const site = sched.sites.find((x) => x.id === raw.siteId) ?? (sched.sites.length === 1 ? sched.sites[0] : undefined);
  const weekdays = [...new Set((raw.weekdays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  const pad = (t: string | null | undefined) => (t && /^\d:\d\d$/.test(t) ? `0${t}` : t);
  const startTime = pad(raw.startTime);
  const endTime = pad(raw.endTime);
  const validFrom = dateOrUndef(raw.validFrom);
  if (!site || !weekdays.length || !startTime || !endTime || !hhmm.test(startTime) || !hhmm.test(endTime) || startTime === endTime || !validFrom) return null;
  const replaces = raw.replacesPatternId && sched.patterns.some((p) => p.id === raw.replacesPatternId) ? raw.replacesPatternId : null;
  return {
    kind: "schedule_change",
    providerId: sender.providerId,
    siteId: site.id,
    weekdays,
    startTime,
    endTime,
    validFrom,
    replacesPatternId: replaces,
    label: `${weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ")} ${startTime}-${endTime} at ${site.name} from ${validFrom}`,
  };
}

function taskPayload(raw: RawSuggestion, link: { scribeId?: string; providerId?: string }, shifts: ShiftRef[]) {
  const title = cleanOutput(raw.taskTitle ?? raw.summary, 140);
  if (!title) return null;
  const shiftId = raw.shiftId && shifts.some((s) => s.id === raw.shiftId) ? raw.shiftId : undefined;
  return {
    kind: "create_task",
    task: {
      title,
      details: cleanOutput(raw.taskDetails, 500),
      dueDate: dateOrUndef(raw.taskDueDate) ?? null,
      scribeId: link.scribeId ?? null,
      providerId: link.providerId ?? null,
      shiftId: shiftId ?? null,
    },
  };
}

/**
 * Runs the model and returns validated Drafts (at most one per kind).
 * Throws when the AI call fails, so the caller can fall back to a "read this email" Task.
 */
export async function extractSuggestions(
  ai: AiRunner,
  sender: Sender,
  email: EmailInput,
  /** The company's sign-in rule: a new Scribe's work email must use one of these. null = any. */
  workDomains: readonly string[] | null,
): Promise<Draft[]> {
  const { system, user } = buildPrompt(sender, email, workDomains);
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: JSON_SCHEMA },
    temperature: 0.1,
    max_tokens: 1200,
  });
  const parsed = z.object({ suggestions: z.array(z.unknown()) }).safeParse(readResponse(out));
  if (!parsed.success) throw new Error("AI returned an unexpected shape");
  const drafts: Draft[] = [];
  const seen = new Set<string>();
  for (const item of parsed.data.suggestions) {
    const raw = RawSuggestion.safeParse(item);
    if (!raw.success) continue;
    const draft = toDraft(raw.data, sender, workDomains);
    if (draft && !seen.has(draft.payload.kind)) {
      seen.add(draft.payload.kind);
      drafts.push(draft);
    }
  }
  return drafts;
}
