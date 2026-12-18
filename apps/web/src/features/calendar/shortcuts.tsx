/** Calendar keyboard shortcuts (SCH11, docs/adr/0025): the help dialog. Computers only. */
import { CALENDAR_SHORTCUTS } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** A mouse or trackpad: the shortcuts are for computers, not phones. */
export const finePointer = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches;

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} aria-labelledby="kb-title" className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle id="kb-title">Keyboard shortcuts</DialogTitle>
        <DialogDescription>On the Shifts tab, when you're not typing in a box.</DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-group gap-y-stack text-sm">
        {CALENDAR_SHORTCUTS.map((s) => (
          <div key={s.keys} className="contents">
            <dt>
              <kbd className="bg-muted rounded-control border px-1.5 py-0.5 font-mono text-xs">{s.keys}</kbd>
            </dt>
            <dd>{s.does}</dd>
          </div>
        ))}
      </dl>
      <DialogFooter>
        <Button type="button" onClick={onClose}>Got it</Button>
      </DialogFooter>
    </Dialog>
  );
}
