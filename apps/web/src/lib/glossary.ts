/**
 * FIR4: short definitions of Roster's words, read from the repo's GLOSSARY.md at build time so
 * there is one source. Loaded on demand by <Term> (components/ui/term.tsx).
 */
import raw from "../../../../GLOSSARY.md?raw";

export function parseGlossary(md: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = md.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^\*\*(.+?)\*\*(?: and \*\*(.+?)\*\*)?:\s*$/.exec(lines[i]!.trim());
    if (!m) continue;
    const def = (lines[i + 1] ?? "").trim();
    if (!def || def.startsWith("_") || def.startsWith("**")) continue;
    for (const term of [m[1], m[2]].filter(Boolean) as string[]) {
      const key = (t: string) => t.toLowerCase().trim();
      if (!out.has(key(term))) out.set(key(term), def);
      // "Last Day Available (LDA)" is also found as "LDA" and "Last Day Available".
      const abbr = /^(.*)\(([^)]+)\)\s*$/.exec(term);
      if (abbr) {
        out.set(key(abbr[1]!), def);
        out.set(key(abbr[2]!), def);
      }
    }
  }
  return out;
}

export const GLOSSARY = parseGlossary(raw);

export function define(term: string): string | undefined {
  return GLOSSARY.get(term.toLowerCase().trim());
}
