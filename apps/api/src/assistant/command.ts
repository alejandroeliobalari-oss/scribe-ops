/**
 * Command bar (AI2, docs/adr/0022): a manager types a change in plain English, such as
 * "Move Sam's Tuesday shifts to Jordan", and Workers AI turns it into Suggestions for the
 * Review Queue. Nothing changes until someone approves (docs/adr/0006). The model only picks
 * from shift and scribe ids we list; anything else is dropped.
 */
import { z } from "zod";
import { checkPatientInfo, blocks, type SuggestionPayload } from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "./extract";
import { cleanOutput } from "./scrub";

export interface CommandShift {
  id: string;
  label: string;
  /** Who has it now; null = open. */
  scribeId: string | null;
  scribeName: string | null;
}

export interface CommandContext {
  today: string;
  scribes: { id: string; name: string }[];
  shifts: CommandShift[];
}

export interface CommandDraft {
  summary: string;
  confidence: number;
  payload: Extract<SuggestionPayload, { kind: "reassign_shifts" }>;
  scribeId: string | null;
}

export type CommandOutcome =
  | { status: "proposed"; drafts: CommandDraft[] }
  | { status: "not_understood"; message: string }
  | { status: "patient_info"; message: string };

/** Most text a command can be; longer is not a command. */
export const COMMAND_MAX = 300;

/** Words of names that appear in the command, so the prompt lists only the shifts that matter. */
export function mentioned<T extends { name: string }>(people: T[], text: string): T[] {
  const words = new Set(
    text
      .toLowerCase()
      .replace(/['’]s\b/g, "")
      .split(/[^a-z0-9-]+/)
      .filter((w) => w.length >= 3),
  );
  return people.filter((p) =>
    p.name
      .toLowerCase()
      .replace(/^dr\.?\s+/, "")
      .split(/[^a-z0-9-]+/)
      .some((w) => w.length >= 3 && words.has(w)),
  );
}

const JSON_SCHEMA = {
  type: "object",
  properties: {
    actions: {
      type: "array",
      // Without minItems the model returns [] for everything; "none" is how it says it can't.
      minItems: 1,
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["reassign", "open", "none"] },
          shiftIds: { type: "array", items: { type: "string" } },
          toScribeId: { type: "string" },
          summary: { type: "string" },
          confidence: { type: "integer" },
        },
        required: ["kind", "summary", "confidence"],
      },
    },
  },
  required: ["actions"],
} as const;

export function buildCommandPrompt(ctx: CommandContext, text: string): { system: string; user: string } {
  const scribes = ctx.scribes.map((s) => `- ${s.id}: ${s.name}`).join("\n") || "(none)";
  const shifts = ctx.shifts.map((s) => `- ${s.id}: ${s.label} · ${s.scribeName ?? "OPEN"}`).join("\n") || "(none)";
  const system = `You turn a scheduling manager's instruction into proposed shift changes, as JSON. A person reviews every change before it happens.
Kinds:
- reassign: give the listed shifts to another scribe. Set shiftIds and toScribeId.
- open: take the scribe off the listed shifts so they become open shifts. Set shiftIds.
- none: the instruction is not one of these, is unclear, or no listed shift fits. Explain briefly in summary.
Rules:
- Copy ids exactly from the lists below. Never invent ids. Include every listed shift that matches, and only those.
- Today is ${ctx.today}. Weekday names mean the next upcoming one unless the instruction says otherwise ("every Tuesday" = all listed Tuesdays).
- summary: one short line in plain English, e.g. "Give Sam Rivera's 2 Tuesday shifts to Jordan Lee".
- confidence: 0-100.
Scribes:
${scribes}
Upcoming shifts (id: day, time · site · provider · current scribe):
${shifts}`;
  return { system, user: text };
}

const RawAction = z.object({
  kind: z.string(),
  shiftIds: z.array(z.string()).optional(),
  toScribeId: z.string().nullable().optional(),
  summary: z.string().optional(),
  confidence: z.coerce.number().optional(),
});

/** Validates the model's actions against what we listed. */
export function toCommandDrafts(raw: unknown, ctx: CommandContext): { drafts: CommandDraft[]; why: string | null } {
  const parsed = z.object({ actions: z.array(z.unknown()) }).safeParse(raw);
  if (!parsed.success) return { drafts: [], why: null };
  const shifts = new Map(ctx.shifts.map((s) => [s.id, s]));
  const scribes = new Map(ctx.scribes.map((s) => [s.id, s]));
  const drafts: CommandDraft[] = [];
  let why: string | null = null;
  for (const item of parsed.data.actions.slice(0, 5)) {
    const a = RawAction.safeParse(item);
    if (!a.success) continue;
    const summary = cleanOutput(a.data.summary, 140);
    if (a.data.kind === "none") {
      why ??= summary ?? null;
      continue;
    }
    if (a.data.kind !== "reassign" && a.data.kind !== "open") continue;
    const to = a.data.kind === "reassign" ? scribes.get(a.data.toScribeId ?? "") : null;
    if (a.data.kind === "reassign" && !to) continue;
    const picked = [...new Set(a.data.shiftIds ?? [])]
      .map((id) => shifts.get(id))
      .filter((s): s is CommandShift => !!s && s.scribeId !== (to?.id ?? null))
      .slice(0, 40);
    if (!picked.length || !summary) continue;
    const from = new Set(picked.map((s) => s.scribeId));
    drafts.push({
      summary,
      confidence: Math.max(0, Math.min(100, Math.round(a.data.confidence ?? 50))),
      scribeId: to?.id ?? (from.size === 1 ? [...from][0]! : null),
      payload: {
        kind: "reassign_shifts",
        shiftIds: picked.map((s) => s.id),
        toScribeId: to?.id ?? null,
        toScribeName: to?.name ?? null,
        shiftLabels: picked.map((s) => `${s.label} (${s.scribeName ?? "open"})`),
      },
    });
  }
  return { drafts, why };
}

export async function runCommand(ai: AiRunner, ctx: CommandContext, text: string): Promise<CommandOutcome> {
  if (blocks(checkPatientInfo(text))) {
    return { status: "patient_info", message: "That looks like patient information. Roster never stores it; leave it out and try again." };
  }
  const { system, user } = buildCommandPrompt(ctx, text);
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: JSON_SCHEMA },
    temperature: 0.1,
    max_tokens: 900,
  });
  const { drafts, why } = toCommandDrafts(readResponse(out), ctx);
  if (drafts.length) return { status: "proposed", drafts };
  return {
    status: "not_understood",
    message: why ?? "I couldn't match that to upcoming shifts. Try naming the scribe and the day, like “Give Sam's Tuesday shifts to Jordan”.",
  };
}
