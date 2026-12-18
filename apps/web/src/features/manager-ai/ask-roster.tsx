/**
 * Ask Roster (AI2, docs/adr/0031): plain-English questions, answered from Roster's own numbers.
 * Read-only; the answer only covers the Divisions the manager looks after.
 */
import { useRef, useState } from "react";
import { Link } from "react-router";
import { Lightbulb, MessageCircleQuestion, Sparkles, X } from "lucide-react";
import { ASK_EXAMPLES, ASK_MAX } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Input } from "@/components/ui/input";
import { JobProgress } from "@/components/ui/job-progress";
import { patientInfoMessage } from "@/lib/patient-info";
import { useAsk } from "./api";

/**
 * One line (TDY5): the box, Ask, and an Examples menu. The answer opens under it and can be cleared,
 * so the top of Today stays one row on a phone.
 */
export function AskRoster() {
  const [question, setQuestion] = useState("");
  const job = useRef<AbortController | null>(null);
  const asked = useAsk(() => job.current?.signal);
  const run = (q: string) => {
    const text = q.trim();
    if (text.length < 3) return;
    job.current?.abort();
    job.current = new AbortController();
    asked.mutate(text);
  };
  // MOT9: Cancel really stops it: the request is dropped and nothing is shown.
  const cancel = () => {
    job.current?.abort();
    asked.reset();
  };
  const a = asked.data;
  return (
    <div className="space-y-2">
      <form
        role="search"
        aria-label="Ask Roster"
        className="flex items-center gap-inner"
        onSubmit={(e) => {
          e.preventDefault();
          run(question);
        }}
      >
        <label htmlFor="ask-roster" className="sr-only">
          Ask Roster a question
        </label>
        <div className="relative min-w-0 flex-1">
          <MessageCircleQuestion className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
          <Input id="ask-roster" className="pl-8" value={question} maxLength={ASK_MAX} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask Roster, e.g. What's open tomorrow?" />
        </div>
        <Button type="submit" variant="outline" loading={asked.isPending} disabled={question.trim().length < 3}>
          Ask
        </Button>
        <Menu label="Example questions" trigger={<><Lightbulb className="size-4" aria-hidden /><span className="max-sm:sr-only">Examples</span></>}>
          {ASK_EXAMPLES.map((q) => (
            <MenuItem
              key={q}
              onSelect={() => {
                setQuestion(q);
                run(q);
              }}
            >
              {q}
            </MenuItem>
          ))}
        </Menu>
      </form>
      {asked.isPending && <JobProgress label="Asking Roster" steps={["Send your question", "Look it up in Roster's numbers", "Show the answer"]} current={1} onCancel={cancel} />}
      {asked.isError && <p role="alert" className="text-destructive text-sm">{patientInfoMessage(asked.error) ?? "Couldn't answer that. Try again."}</p>}
      {a && (
        <div aria-live="polite" className="bg-card relative space-y-2 rounded-card border p-3 pr-10">
          <Button type="button" variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5" aria-label="Clear the answer" onClick={() => asked.reset()}>
            <X />
          </Button>
          {a.heading && <p className="text-muted-foreground text-xs font-medium">{a.heading}</p>}
          <p className="text-sm font-medium">{a.answer}</p>
          {a.byAi && (
            <p className="text-muted-foreground flex items-center gap-inner text-xs">
              <Sparkles className="size-3" aria-hidden /> Worded by AI from Roster's numbers: {a.facts}
            </p>
          )}
          {a.rows.length > 0 && (
            <ul className="divide-y rounded-control border text-sm" aria-label="Answer details">
              {a.rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-stack px-3 py-1.5">
                  {r.link ? (
                    <Link to={r.link} className="font-medium hover:underline">
                      {r.title}
                    </Link>
                  ) : (
                    <span className="font-medium">{r.title}</span>
                  )}
                  {r.detail && <span className="text-muted-foreground text-xs">{r.detail}</span>}
                </li>
              ))}
            </ul>
          )}
          {a.more > 0 && <p className="text-muted-foreground text-xs">And {a.more} more.</p>}
        </div>
      )}
    </div>
  );
}
