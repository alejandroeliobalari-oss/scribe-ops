/**
 * Ask the help drawer (ONB7, docs/adr/0043): a question box in "How this works". The browser picks
 * the help entries that share words with the question (every page's help, the glossary and the
 * abbreviations in docs/design/words.md) and the API answers from those only, with links to the
 * pages it used. Read-only, and it says "I don't know" when the help doesn't cover it.
 * Loaded on demand, so the glossary isn't part of every page.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, MessageCircleQuestion } from "lucide-react";
import { rankHelp, type HelpAnswer, type HelpSource } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { post } from "@/lib/api";
import { GLOSSARY } from "@/lib/glossary";
import words from "../../../../../docs/design/words.md?raw";
import { HELP, helpFor } from "./help-content";

/** Every help entry as plain text, one per page, plus the glossary and abbreviations. */
export function helpSources(): HelpSource[] {
  const pages = Object.entries(HELP).map(([path, t]) => ({
    path,
    title: t.title,
    text: [t.summary, ...t.points.map((p) => `${p.q} ${p.a}`), ...(t.terms ?? []).map((x) => `${x.term}: ${x.meaning}`)].join("\n").slice(0, 4000),
  }));
  // The glossary in slices small enough to send, so a question finds the slice with its word.
  const defs = [...GLOSSARY].map(([term, def]) => `${term}: ${def}`);
  const glossary: HelpSource[] = [];
  for (let i = 0, n = 1; i < defs.length; n++) {
    let text = "";
    while (i < defs.length && text.length + defs[i]!.length < 3500) text += `${defs[i++]}\n`;
    if (!text) text = defs[i++]!.slice(0, 3500);
    glossary.push({ path: `/glossary-${n}`, title: "Roster's words", text });
  }
  const abbr = words.match(/## Abbreviations[\s\S]*?(?=\n## )/)?.[0] ?? "";
  return [...pages, ...glossary, ...(abbr ? [{ path: "/words", title: "Abbreviations", text: abbr.slice(0, 4000) }] : [])];
}

export default function HelpAsk({ pathname, onNavigate }: { pathname: string; onNavigate: () => void }) {
  const [q, setQ] = useState("");
  const sources = useMemo(helpSources, []);
  const ask = useMutation({
    mutationFn: (question: string) => post<HelpAnswer>("/api/help/ask", { question, sources: rankHelp(question, sources, pathname, 5) }),
  });
  const a = ask.data;
  // Only real pages are links; the glossary slices are not.
  const links = (a?.links ?? []).filter((l) => helpFor(l.path) && !l.path.startsWith("/glossary") && l.path !== "/words");
  return (
    <section aria-labelledby="help-ask" className="space-y-2 border-t pt-3">
      <h3 id="help-ask" className="flex items-center gap-inner text-sm font-semibold">
        <MessageCircleQuestion className="text-muted-foreground size-4" aria-hidden /> Ask a question
      </h3>
      <form
        className="flex gap-inner"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim().length >= 3) ask.mutate(q.trim());
        }}
      >
        <label htmlFor="help-ask-input" className="sr-only">
          Your question about Roster
        </label>
        <Input id="help-ask-input" data-no-dirty value={q} maxLength={300} onChange={(e) => setQ(e.target.value)} placeholder="How do I…" className="min-w-0 flex-1" />
        <Button type="submit" variant="outline" disabled={ask.isPending || q.trim().length < 3}>
          {ask.isPending ? "Asking…" : "Ask"}
        </Button>
      </form>
      <p className="text-muted-foreground text-xs">Answers come only from Roster's help. It can't see or change your data.</p>
      {ask.isError && <p className="text-destructive text-sm">That didn't work. Check your connection and try again.</p>}
      {a && (
        <div role="status" className="bg-muted/50 space-y-2 rounded-card p-3 text-sm">
          <p>{a.answer}</p>
          {links.length > 0 && (
            <ul className="space-y-1">
              {links.map((l) => (
                <li key={l.path}>
                  <Link to={l.path} onClick={onNavigate} className="text-link inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                    Open {l.title} <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
