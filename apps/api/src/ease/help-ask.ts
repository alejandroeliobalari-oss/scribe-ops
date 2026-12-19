/**
 * Ask the help drawer (ONB7, docs/adr/0043). The browser picks the few help entries that match
 * the question (rankHelp over help-content.ts and the glossary) and sends them with it; the AI may
 * answer only from those. Read-only: it never changes anything. When the entries don't cover the
 * question, or the AI is slow or missing, the answer is "I don't know" plus links to the closest pages.
 */
import { HELP_UNKNOWN, helpWords, type HelpAnswer, type HelpAskInput } from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { timed } from "../manager-ai/ask";

const SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string" },
    used: { type: "array", items: { type: "string" } },
    unknown: { type: "boolean" },
  },
  required: ["answer", "used", "unknown"],
};

export async function answerHelp(ai: AiRunner | null | undefined, input: HelpAskInput): Promise<HelpAnswer> {
  const sources = input.sources.filter((s) => s.text.trim());
  const closest = sources.slice(0, 3).map((s) => ({ path: s.path, title: s.title }));
  // Nothing shares a word with the question: don't even ask.
  const q = new Set(helpWords(input.question));
  const overlap = sources.some((s) => helpWords(`${s.title} ${s.text}`).some((w) => q.has(w)));
  if (!sources.length || !overlap) return { answer: HELP_UNKNOWN, links: [], unknown: true };
  if (!ai) return { answer: "Here are the help pages closest to your question.", links: closest, unknown: false };

  const system = `You answer questions from managers about Roster, a scheduling app for medical scribes.
Answer ONLY from the help entries below. If they don't answer the question, set unknown to true and say you don't know.
Never invent buttons, pages or rules. Keep it under 80 words, plain sentences, no markdown. Use the app's words as written.
In "used", list the path of each entry you used.

${sources.map((s) => `[${s.path}] ${s.title}\n${s.text}`).join("\n\n")}`;
  try {
    const out = await timed(
      ai.run(AI_MODEL, {
        messages: [
          { role: "system", content: system },
          { role: "user", content: input.question },
        ],
        response_format: { type: "json_schema", json_schema: SCHEMA },
        temperature: 0,
        max_tokens: 300,
      }),
      8000,
    );
    const raw = readResponse(out) as { answer?: unknown; used?: unknown; unknown?: unknown } | null;
    const text = typeof raw?.answer === "string" ? raw.answer.trim() : "";
    if (!raw || raw.unknown === true || !text) return { answer: HELP_UNKNOWN, links: closest, unknown: true };
    const used = Array.isArray(raw.used) ? raw.used.filter((p): p is string => typeof p === "string") : [];
    const links = sources.filter((s) => used.includes(s.path)).map((s) => ({ path: s.path, title: s.title }));
    return { answer: text.slice(0, 800), links: links.length ? links : closest.slice(0, 1), unknown: false };
  } catch {
    return { answer: "Roster couldn't write an answer just now. These help pages are closest to your question.", links: closest, unknown: false };
  }
}
