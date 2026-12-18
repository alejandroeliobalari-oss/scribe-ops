/** Choose and reorder the Today cards (TDY7). Saved per person in this browser. */
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/toast";
import { moveCard, TODAY_CARD_TITLE, type TodayLayout } from "./today-layout";

export function CustomizeTodayDialog({ open, layout, onSave, onClose }: { open: boolean; layout: TodayLayout; onSave: (l: TodayLayout | null) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(layout);
  const toast = useToast();
  useEffect(() => {
    if (open) setDraft(layout);
  }, [open, layout]);
  const shown = draft.order.length - draft.hidden.length;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} aria-labelledby="today-customize-title" className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle id="today-customize-title">Customize Today</DialogTitle>
        <DialogDescription>Choose which cards show and in what order. Cards with nothing in them fold into the All clear row.</DialogDescription>
      </DialogHeader>
      <ol className="divide-y rounded-control border" aria-label="Cards">
        {draft.order.map((id, i) => {
          const on = !draft.hidden.includes(id);
          const title = TODAY_CARD_TITLE[id];
          return (
            <li key={id} className="flex items-center gap-stack px-3 py-1.5">
              <label className="flex min-w-0 flex-1 items-center gap-stack text-sm">
                <Checkbox
                  checked={on}
                  disabled={on && shown === 1}
                  onChange={(e) => setDraft({ ...draft, hidden: e.target.checked ? draft.hidden.filter((h) => h !== id) : [...draft.hidden, id] })}
                />
                <span className={on ? undefined : "text-muted-foreground"}>{title}</span>
              </label>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${title} up`} disabled={i === 0} onClick={() => setDraft({ ...draft, order: moveCard(draft.order, id, -1) })}>
                <ArrowUp />
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${title} down`} disabled={i === draft.order.length - 1} onClick={() => setDraft({ ...draft, order: moveCard(draft.order, id, 1) })}>
                <ArrowDown />
              </Button>
            </li>
          );
        })}
      </ol>
      <DialogFooter className="sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            onSave(null);
            toast("Today is back to the standard cards.");
            onClose();
          }}
        >
          Reset
        </Button>
        <Button
          type="button"
          onClick={() => {
            onSave(draft);
            onClose();
          }}
        >
          Save
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
