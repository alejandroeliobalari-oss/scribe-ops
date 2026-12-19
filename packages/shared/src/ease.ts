/**
 * Everyday ease of use (ideas round three, WS2, docs/adr/0043): peek cards, "Report a problem"
 * and the help drawer's question box. Recents, pins, the start page and form drafts are kept in
 * the browser and need no shared types beyond StartPage (manager-ai.ts).
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

// ---- Peek cards (EVE2) --------------------------------------------------------------------------

export const PEEK_KINDS = ["scribe", "provider", "site"] as const;
export type PeekKind = (typeof PEEK_KINDS)[number];

/** What a peek card shows: a few facts and a link to the full page. */
export interface PeekView {
  kind: PeekKind;
  id: string;
  name: string;
  /** Scribe or provider phone; a site's clinic contact. Null when not on file or hidden. */
  phone: string | null;
  /** Home Division (scribe), Division (provider), or the Divisions working there (site). */
  division: string | null;
  /** "Mon, Dec 22, 8:00 AM, Dr. Lee at Northside", or null when none in the next 60 days. */
  nextShift: { id: string; label: string } | null;
  /** Short extra facts, e.g. "In training", "Spanish", "Address: 12 Main St". */
  facts: string[];
  /** The page to open, e.g. "/scribes/scr_1". */
  href: string;
}

// ---- Report a problem (EVE5) --------------------------------------------------------------------

export const PROBLEM_KINDS = ["bug", "idea"] as const;
export const PROBLEM_KIND_LABEL: Record<(typeof PROBLEM_KINDS)[number], string> = { bug: "Something's wrong", idea: "An idea" };

/** Biggest screenshot accepted, as a data URL (D1 rows stay well under their 2 MB limit). */
export const PROBLEM_SCREENSHOT_MAX = 900_000;

export const ProblemReportInput = z.object({
  kind: z.enum(PROBLEM_KINDS),
  text: patientSafe(z.string().trim().min(3, "Say what happened or what you'd like.").max(4000)),
  /** Path and search, e.g. "/coverage?from=2026-12-01". Never a full URL. */
  page: z.string().startsWith("/").max(500),
  device: z.string().max(200),
  screenshot: z
    .string()
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "The screenshot isn't an image.")
    .max(PROBLEM_SCREENSHOT_MAX, "The screenshot is too big. Send it without one.")
    .nullish(),
});
export type ProblemReportInput = z.infer<typeof ProblemReportInput>;

export interface ProblemReportResult {
  id: string;
  /** Where it went: the change inbox on GitHub, or a Task when GitHub couldn't be reached. */
  filedAs: "issue" | "task";
  issueNumber: number | null;
  issueUrl: string | null;
  taskId: string | null;
}

/**
 * The GitHub issue for a report. The repository is public, so the body carries only what the
 * manager typed, the page's path and the device; the screenshot stays in Roster behind sign-in.
 */
export function problemIssue(r: { kind: "bug" | "idea"; text: string; page: string; device: string; reporter: string; screenshotUrl: string | null; reportId: string }): {
  title: string;
  body: string;
} {
  const first = r.text.split(/\n/)[0]!.trim();
  const short = first.length > 70 ? `${first.slice(0, 67).trimEnd()}…` : first;
  const title = `[Change] ${short}`;
  const lines = [
    `### What's wrong or missing?`,
    r.kind === "bug" ? r.text : "_No response_",
    ``,
    `### What do you want instead?`,
    r.kind === "idea" ? r.text : "_Not said: see above._",
    ``,
    `### Where in Roster?`,
    `Admin app`,
    ``,
    `### Screenshots`,
    r.screenshotUrl ? `Saved in Roster (managers sign in to see it): ${r.screenshotUrl}` : "_No response_",
    ``,
    `### How soon?`,
    `Whenever`,
    ``,
    `---`,
    `Sent from Roster's "Report a problem" by ${r.reporter}.`,
    `Page: \`${r.page}\``,
    `Device: ${r.device}`,
    `Report: ${r.reportId}`,
  ];
  return { title, body: lines.join("\n") };
}

// ---- Ask the help drawer (ONB7) -----------------------------------------------------------------

/** One help entry the browser picked as relevant and sends along with the question. */
export const HelpSource = z.object({
  /** The page's path, e.g. "/coverage". */
  path: z.string().startsWith("/").max(80),
  title: z.string().max(80),
  text: z.string().max(4000),
});
export type HelpSource = z.infer<typeof HelpSource>;

export const HelpAskInput = z.object({
  question: z.string().trim().min(3).max(300),
  /** At most 6 entries; the answer may only use these. */
  sources: z.array(HelpSource).max(6),
});
export type HelpAskInput = z.infer<typeof HelpAskInput>;

export interface HelpAnswer {
  /** Plain text. "I don't know" when the help doesn't cover it. */
  answer: string;
  /** Pages the answer used, for "Open Coverage" links. */
  links: { path: string; title: string }[];
  /** True when nothing in the help covers the question. */
  unknown: boolean;
}

export const HELP_UNKNOWN = "I don't know. The help in Roster doesn't cover that yet. Try Report a problem in your account menu to ask for it.";

const STOP = new Set("a an and are as at be but by can do does for from how i if in is it its me my of on or so that the this to was what when where which who why will with you your tomorrow yesterday".split(" "));

/** Lowercase words worth matching, without common little words. */
export function helpWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/**
 * Ranks help entries for a question by shared words, title words counting three times. Entries
 * that share nothing are dropped; the current page gets a small lift.
 */
export function rankHelp<T extends { path: string; title: string; text: string }>(question: string, entries: T[], currentPath?: string, limit = 5): T[] {
  const q = new Set(helpWords(question));
  if (!q.size) return [];
  const scored = entries
    .map((e) => {
      const title = new Set(helpWords(e.title));
      const body = helpWords(e.text);
      let score = 0;
      for (const w of q) {
        if (title.has(w)) score += 3;
        const n = body.filter((b) => b === w).length;
        score += Math.min(n, 3);
      }
      if (score > 0 && currentPath && e.path === currentPath) score += 1;
      return { e, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.e);
}
