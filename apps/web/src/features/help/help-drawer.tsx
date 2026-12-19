/**
 * The "How this works" drawer on each admin page (LIV7, docs/adr/0033). AppShell provides it;
 * PageHeader shows the button whenever the current page has a topic in help-content.ts.
 * Scribes' portal has no provider, so the button never shows there.
 */
import { Suspense, createContext, lazy, useContext, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { CircleHelp } from "lucide-react";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { helpFor, type HelpTopic } from "./help-content";

// ONB7: the question box loads only when the drawer opens.
const HelpAsk = lazy(() => import("./help-ask"));

const HelpContext = createContext<{ topic: HelpTopic; open: () => void } | null>(null);

export function HelpProvider({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const topic = helpFor(pathname);
  const [shown, setShown] = useState(false);
  const value = useMemo(() => (topic ? { topic, open: () => setShown(true) } : null), [topic]);
  return (
    <HelpContext.Provider value={value}>
      {children}
      {topic && (
        <Dialog
          open={shown}
          onOpenChange={setShown}
          aria-labelledby="help-title"
          className="sm:mt-0 sm:mr-0 sm:mb-0 sm:h-svh sm:max-h-svh sm:max-w-md sm:rounded-none sm:border-y-0 sm:border-r-0"
        >
          <HelpBody topic={topic} />
          {shown && (
            <Suspense fallback={null}>
              <HelpAsk pathname={pathname} onNavigate={() => setShown(false)} />
            </Suspense>
          )}
        </Dialog>
      )}
    </HelpContext.Provider>
  );
}

function HelpBody({ topic }: { topic: HelpTopic }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle id="help-title">How {topic.title} works</DialogTitle>
        <DialogDescription>{topic.summary}</DialogDescription>
      </DialogHeader>
      {topic.points.length > 0 && (
        <dl className="space-y-3 text-sm">
          {topic.points.map((p) => (
            <div key={p.q}>
              <dt className="font-medium">{p.q}</dt>
              <dd className="text-muted-foreground mt-0.5">{p.a}</dd>
            </div>
          ))}
        </dl>
      )}
      {topic.terms && topic.terms.length > 0 && (
        <section aria-labelledby="help-terms" className="bg-muted/50 space-y-2 rounded-card p-3 text-sm">
          <h3 id="help-terms" className="text-muted-foreground text-xs font-semibold">
            Words on this page
          </h3>
          <dl className="space-y-1.5">
            {topic.terms.map((t) => (
              <div key={t.term}>
                <dt className="inline font-medium">{t.term}: </dt>
                <dd className="text-muted-foreground inline">{t.meaning}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

/** "How this works", shown by PageHeader when the page has help. */
export function HelpButton() {
  const help = useContext(HelpContext);
  if (!help) return null;
  return (
    <Button variant="ghost" size="sm" onClick={help.open} className="text-muted-foreground -ml-2 h-8 px-2" aria-haspopup="dialog">
      <CircleHelp /> How this works
    </Button>
  );
}
