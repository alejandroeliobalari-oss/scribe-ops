/**
 * Ask Roster (AI2, docs/adr/0031): plain-English questions, answered from Roster's own numbers.
 * Read-only; the answer only covers the Divisions the manager looks after.
 */
import { useState } from "react";
import { Link } from "react-router";
import { MessageCircleQuestion, Sparkles } from "lucide-react";
import { ASK_EXAMPLES, ASK_MAX } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { patientInfoMessage } from "@/lib/patient-info";
import { useAsk } from "./api";

export function AskRoster() {
  const [question, setQuestion] = useState("");
  const asked = useAsk();
  const run = (q: string) => {
    const text = q.trim();
    if (text.length >= 3) asked.mutate(text);
  };
  const a = asked.data;
  return (
    <Card>
      <CardContent className="space-y-3">
        <form
          role="search"
          aria-label="Ask Roster"
          className="flex gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(question);
          }}
        >
          <label htmlFor="ask-roster" className="sr-only">
            Ask Roster a question
          </label>
          <Input id="ask-roster" value={question} maxLength={ASK_MAX} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask Roster, e.g. What's open tomorrow?" />
          <Button type="submit" loading={asked.isPending} disabled={question.trim().length < 3}>
            <MessageCircleQuestion /> Ask
          </Button>
        </form>
        {!a && !asked.isPending && (
          <div className="flex flex-wrap gap-inner" aria-label="Example questions">
            {ASK_EXAMPLES.map((q) => (
              <Button
                key={q}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 rounded-pill text-xs font-normal"
                onClick={() => {
                  setQuestion(q);
                  run(q);
                }}
              >
                {q}
              </Button>
            ))}
          </div>
        )}
        {asked.isError && <p role="alert" className="text-destructive text-sm">{patientInfoMessage(asked.error) ?? "Couldn't answer that. Try again."}</p>}
        {a && (
          <div aria-live="polite" className="space-y-2">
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
      </CardContent>
    </Card>
  );
}
