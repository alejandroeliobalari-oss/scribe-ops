/**
 * Reads WhatsApp messages that the Admin shared or pasted into Roster and turns shift
 * requests in them into Tasks (title, details, links). Pure apart from the AI call, so it is
 * easy to test with a fake model.
 *
 * Follows docs/adr/0006 and 0004: the model never picks ids on its own (a scribe comes from a
 * name match against the directory, a shift id must be one we listed), its output is cleaned
 * of patient identifiers, and the message text itself is never stored, only a short summary.
 * A Task changes nothing in the schedule: the Admin still assigns or drops the shift.
 */
import { z } from "zod";
import { AI_MODEL, readResponse, type AiRunner, type ShiftRef } from "../assistant/extract";
import { cleanOutput, maskPatientIdentifiers } from "../assistant/scrub";

/** WhatsApp messages are short; a pasted chat can be longer, so we keep the newest part. */
export const MAX_MESSAGE_CHARS = 4000;
/** At most this many Tasks from one share, so a pasted chat history can't flood the list. */
export const MAX_REQUESTS = 5;

export const REQUEST_KINDS = ["pick_up", "drop", "swap"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export interface ScribeRef {
  id: string;
  name: string;
}

export interface DatedShiftRef extends ShiftRef {
  /** YYYY-MM-DD the shift starts, in its site's zone. */
  date: string;
}

export interface AssignedShiftRef extends DatedShiftRef {
  scribeId: string;
}

export interface WhatsAppContext {
  /** YYYY-MM-DD in the org's zone. */
  today: string;
  /** Active Scribes, for matching the sender's name. */
  scribes: ScribeRef[];
  /** Upcoming Open Shifts, for pick-up requests. */
  openShifts: DatedShiftRef[];
  /** Upcoming assigned Shifts, for drop and swap requests. */
  assignedShifts: AssignedShiftRef[];
  /** Set when the Admin picked who the message is from. */
  fromScribeId?: string | null;
}

export interface ShiftRequestTask {
  kind: RequestKind;
  title: string;
  details: string;
  dueDate: string | null;
  scribeId: string | null;
  shiftId: string | null;
}

const RawRequest = z.object({
  kind: z.string(),
  scribeName: z.string().nullable().optional(),
  shiftId: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  time: z.string().nullable().optional(),
  place: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
});
type RawRequest = z.infer<typeof RawRequest>;

const str = { type: "string" } as const;
const JSON_SCHEMA = {
  type: "object",
  properties: {
    requests: {
      type: "array",
      // The live model returns an empty list for everything unless one item is required;
      // "none" is how it says the messages hold no shift request (see PR #14).
      minItems: 1,
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...REQUEST_KINDS, "none"] },
          scribeName: str,
          shiftId: str,
          date: str,
          time: str,
          place: str,
          summary: str,
        },
        required: ["kind", "summary"],
      },
    },
  },
  required: ["requests"],
} as const;

const list = (refs: ShiftRef[]) => (refs.length ? refs.map((s) => `- ${s.id}: ${s.label}`).join("\n") : "(none)");

export function buildPrompt(text: string, ctx: WhatsAppContext): { system: string; user: string } {
  const from = ctx.fromScribeId ? ctx.scribes.find((s) => s.id === ctx.fromScribeId)?.name : undefined;
  const nameOf = new Map(ctx.scribes.map((s) => [s.id, s.name]));
  const assigned = ctx.assignedShifts.map((s) => ({ id: s.id, label: `${s.label} · scribe ${nameOf.get(s.scribeId) ?? "unknown"}` }));
  const system = `You help the Admin of a team of medical scribes. The Admin shares WhatsApp messages from scribes. Find every request about a shift and return JSON.
Kinds:
- pick_up: someone wants to work an extra or open shift.
- drop: someone wants to be taken off a shift they have, or can't make it (sick, running late counts only if they can't come).
- swap: someone wants to trade a shift with someone else.
- none: the messages hold no shift request (greetings, thanks, chatter, an announcement from the Admin). Return exactly one item with kind "none" then.
Rules:
- One item per request, at most ${MAX_REQUESTS}.
- scribeName: the person asking, as written (a chat line often starts with "[date, time] Name:" or "Name:"). ${from ? `If no name is given, the messages are from ${from}.` : "Leave it empty if unknown."}
- shiftId: copy exactly from a list below when one listed shift clearly matches; never invent ids. pick_up uses the open shifts list; drop and swap use the assigned list.
- date YYYY-MM-DD for the shift asked about. Today is ${ctx.today}; resolve "Friday" or "tomorrow" from today. time like "07:00-19:00" if given. place: site or provider if given.
- summary: one short line, max 120 characters, in plain English, e.g. "Sam can pick up Friday 7-7 at Central ED".
- NEVER include patient information or health details: no patient names, dates of birth, record numbers, rooms or diagnoses. Say "can't make it" instead of why.
Open shifts:
${list(ctx.openShifts)}
Assigned shifts:
${list(assigned)}`;
  const user = maskPatientIdentifiers(text.replace(/\r\n/g, "\n").trim()).slice(-MAX_MESSAGE_CHARS);
  return { system, user };
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** Exact name first, then a unique first-name match; never a guess between two people. */
export function matchScribe(name: string | null | undefined, scribes: ScribeRef[]): ScribeRef | null {
  const n = name?.toLowerCase().replace(/[^\p{L}\s'-]/gu, "").replace(/\s+/g, " ").trim();
  if (!n) return null;
  const exact = scribes.filter((s) => s.name.toLowerCase() === n);
  if (exact.length === 1) return exact[0]!;
  const first = n.split(" ")[0]!;
  const byFirst = scribes.filter((s) => s.name.toLowerCase().split(/\s+/)[0] === first);
  return byFirst.length === 1 ? byFirst[0]! : null;
}

const VERB: Record<RequestKind, string> = { pick_up: "wants to pick up", drop: "wants to drop", swap: "wants to swap" };
const NEXT_STEP: Record<RequestKind, string> = {
  pick_up: "Assign it from Open Shifts if it works.",
  drop: "If you agree, clear the scribe from the shift on the Calendar; it then shows in Open Shifts.",
  swap: "Change the scribes on the Calendar if you agree.",
};

/** Maps one raw model item to a Task, or null when it isn't a usable request. */
export function toTask(raw: RawRequest, ctx: WhatsAppContext): ShiftRequestTask | null {
  if (!(REQUEST_KINDS as readonly string[]).includes(raw.kind)) return null;
  const kind = raw.kind as RequestKind;
  const scribe = matchScribe(raw.scribeName, ctx.scribes) ?? ctx.scribes.find((s) => s.id === ctx.fromScribeId) ?? null;

  let shift: DatedShiftRef | undefined;
  if (raw.shiftId) {
    if (kind === "pick_up") shift = ctx.openShifts.find((s) => s.id === raw.shiftId);
    else {
      const a = ctx.assignedShifts.find((s) => s.id === raw.shiftId);
      // A drop or swap must be about the sender's own shift when we know the sender.
      if (a && (!scribe || a.scribeId === scribe.id)) shift = a;
    }
  }

  const who = scribe?.name ?? cleanOutput(raw.scribeName, 60) ?? "Someone on WhatsApp";
  const asked = [raw.date && isoDate.test(raw.date) ? raw.date : null, cleanOutput(raw.time, 20), cleanOutput(raw.place, 60)]
    .filter(Boolean)
    .join(" ");
  const what = shift?.label ?? (asked || "a shift");
  const title = cleanOutput(`${who} ${VERB[kind]} ${what}`, 140)!;
  const summary = cleanOutput(raw.summary, 160);
  const details = [
    `From WhatsApp.${summary ? ` ${summary}` : ""}`,
    shift ? NEXT_STEP[kind] : "Roster couldn't tell which shift this is; check the Calendar.",
    scribe ? null : "The sender isn't matched to a scribe in the directory.",
  ]
    .filter(Boolean)
    .join("\n");
  // Due on the shift's day (or the day asked about), so requests sort by urgency.
  const day = shift?.date ?? (raw.date && isoDate.test(raw.date) ? raw.date : null);
  return { kind, title, details, dueDate: day && day >= ctx.today ? day : null, scribeId: scribe?.id ?? null, shiftId: shift?.id ?? null };
}

/** Runs the model over the shared text. Throws when the AI call fails, so the caller can say so. */
export async function readShiftRequests(ai: AiRunner, text: string, ctx: WhatsAppContext): Promise<ShiftRequestTask[]> {
  const { system, user } = buildPrompt(text, ctx);
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: JSON_SCHEMA },
    temperature: 0.1,
    max_tokens: 900,
  });
  const parsed = z.object({ requests: z.array(z.unknown()) }).safeParse(readResponse(out));
  if (!parsed.success) throw new Error("AI returned an unexpected shape");
  const tasks: ShiftRequestTask[] = [];
  const seen = new Set<string>();
  for (const item of parsed.data.requests) {
    const raw = RawRequest.safeParse(item);
    if (!raw.success) continue;
    const task = toTask(raw.data, ctx);
    if (task && !seen.has(task.title) && tasks.length < MAX_REQUESTS) {
      seen.add(task.title);
      tasks.push(task);
    }
  }
  return tasks;
}
