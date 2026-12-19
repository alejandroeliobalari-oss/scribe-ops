/**
 * "Let AI decide" for email Task rules (docs/adr/0037). Workers AI reads one email that already
 * passed the rule's sender and word checks, says whether it fits what the person described, and
 * writes the task. The email goes in with quoted history and signatures cut and patient identifiers
 * masked (assistant/scrub.ts); nothing from it is stored except what the AI wrote, which is checked
 * for patient information again before it becomes a task.
 */
import { z } from "zod";
import { blocks, checkPatientInfo } from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { cleanOutput, prepareBody } from "../assistant/scrub";

export interface AiEmail {
  from: string;
  /** "a scribe", "a provider", "leadership", or null when the sender isn't known. */
  kind: string | null;
  subject: string;
  body: string;
}

export interface AiTask {
  fits: boolean;
  title: string | null;
  details: string | null;
  dueInDays: number | null;
  /** A general announcement to read, not something to do: an FYI task with no due date. */
  fyi: boolean;
}

const JSON_SCHEMA = {
  type: "object",
  properties: {
    fits: { type: "boolean" },
    title: { type: "string" },
    details: { type: "string" },
    due_in_days: { type: ["integer", "null"] },
    fyi: { type: "boolean" },
  },
  required: ["fits", "title", "details", "due_in_days", "fyi"],
} as const;

const Raw = z.object({
  fits: z.boolean(),
  title: z.string().nullish(),
  details: z.string().nullish(),
  due_in_days: z.number().int().nullish(),
  fyi: z.boolean().nullish(),
});

export function buildAiPrompt(ask: string, email: AiEmail): { system: string; user: string } {
  const system = [
    "You help a manager of medical scribes keep a to-do list from their email and chat messages.",
    `The manager wants a task only for emails about: ${ask}`,
    "Decide if this message clearly is about that. If unsure, fits is false.",
    ...(email.kind === "leadership" && ask.includes("leadership") ? ["This email is from leadership, so fits is true."] : []),
    "fyi is true when it is a general announcement to read (news, a reminder sent to many people), not something this manager has to do.",
    "If it fits, write a task: a title under 90 characters that says what the manager should do (start with a verb), and details in one or two short sentences.",
    "due_in_days: 0 if it needs doing today, 1 for tomorrow, up to 14; null if there is no deadline.",
    "Never write patient names, dates of birth, record numbers or any medical details. Use the sender's name only if given.",
    'Answer only with JSON: {"fits": boolean, "title": string, "details": string, "due_in_days": integer or null, "fyi": boolean}.',
  ].join("\n");
  const user = `From: ${email.from}${email.kind ? ` (${email.kind})` : ""}
Subject: ${prepareBody(email.subject).slice(0, 300)}

${prepareBody(email.body).slice(0, 4000)}`;
  return { system, user };
}

const safe = (text: string | null | undefined, max: number) => {
  const t = cleanOutput(text, max);
  return t && !blocks(checkPatientInfo(t)) ? t : null;
};

/** Asks the model. Throws when the call fails, so the caller can record it and move on. */
export async function askAi(ai: AiRunner, ask: string, email: AiEmail): Promise<AiTask> {
  const { system, user } = buildAiPrompt(ask, email);
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: JSON_SCHEMA },
    temperature: 0.1,
    max_tokens: 300,
  });
  const raw = Raw.safeParse(readResponse(out));
  if (!raw.success) throw new Error("AI returned an unexpected shape");
  const d = raw.data.due_in_days;
  const fyi = raw.data.fits && !!raw.data.fyi;
  const title = raw.data.fits ? safe(raw.data.title, fyi ? 134 : 140) : null;
  return {
    fyi,
    fits: raw.data.fits,
    title: title && fyi && !/^fyi\b/i.test(title) ? `FYI: ${title}` : title,
    details: raw.data.fits ? safe(raw.data.details, 500) : null,
    dueInDays: raw.data.fits && !fyi && typeof d === "number" && d >= 0 && d <= 30 ? d : null,
  };
}
