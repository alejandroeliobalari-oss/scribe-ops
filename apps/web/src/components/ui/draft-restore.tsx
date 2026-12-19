import { History } from "lucide-react";
import { Button } from "@/components/ui/button";

/** FRM15: "You have an unsent draft from before. Restore it?" Shown above a long text field. */
export function DraftRestore({ onRestore, onDiscard, what }: { onRestore: () => void; onDiscard: () => void; /** EVE7: "new shift", "rule"… for a whole form. */ what?: string }) {
  return (
    <div role="status" className="bg-muted/60 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
      <History className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <span className="flex-1">{what ? `You have an unfinished ${what} from earlier.` : "You have an unsent draft from earlier."}</span>
      <Button size="sm" variant="outline" onClick={onDiscard}>
        Discard
      </Button>
      <Button size="sm" onClick={onRestore}>
        Restore draft
      </Button>
    </div>
  );
}
