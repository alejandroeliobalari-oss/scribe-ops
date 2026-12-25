/** Scribe history summary (AI7), workstream 8, flag "scribe_summary": one paragraph for a review or reference. */
import { useState } from "react";
import { Copy, ScrollText } from "lucide-react";
import type { ScribeSummary } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useFlag } from "@/lib/flags";
import { errorMessage } from "@/features/directory/shared";
import { fetchScribeSummary } from "./api";

export function ScribeSummaryButton({ scribeId, name }: { scribeId: string; name: string }) {
  const on = useFlag("scribe_summary");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ data?: ScribeSummary; error?: string }>({});
  if (!on) return null;
  const run = () => {
    setOpen(true);
    setState({});
    fetchScribeSummary(scribeId).then(
      (data) => setState({ data }),
      (e: unknown) => setState({ error: errorMessage(e) }),
    );
  };
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={run}>
        <ScrollText /> Summarize history
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader>
          <DialogTitle>{name}: last 12 months</DialogTitle>
          <DialogDescription>
            {state.data ? (state.data.byAi ? "Written by AI from Roster's records. Check it before you use it." : "The AI isn't available, so here are the facts as they are.") : "Writing…"}
          </DialogDescription>
        </DialogHeader>
        {state.error && <p className="text-destructive text-sm">{state.error}</p>}
        {state.data && <p className="text-sm leading-relaxed">{state.data.text}</p>}
        {state.data && (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => navigator.clipboard.writeText(state.data!.text).then(() => toast("Summary copied."))}>
              <Copy /> Copy
            </Button>
          </DialogFooter>
        )}
      </Dialog>
    </>
  );
}
