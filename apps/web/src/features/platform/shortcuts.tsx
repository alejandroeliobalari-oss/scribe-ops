/**
 * Keyboard shortcuts for the whole admin app (SHL16, FIR3), on computers:
 * - "g" then a letter goes to a main page ("g c" Calendar, "g a" Approvals...).
 * - "/" opens search; Ctrl K (Cmd K on a Mac) does too.
 * - "?" lists every shortcut. A page with its own list (the Calendar) marks its root with
 *   data-shortcuts-owner and its sheet shows instead; this one still lists the global keys.
 * Keys never fire while typing in a box or while a dialog is open.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { CALENDAR_SHORTCUTS } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, isDialogOpen } from "@/components/ui/dialog";
import { useWords } from "@/lib/words";

export const GO_TO: { key: string; to: string; label: string }[] = [
  { key: "t", to: "/today", label: "Today" },
  { key: "c", to: "/", label: "Calendar" },
  { key: "o", to: "/coverage#open-shifts", label: "Open shifts" },
  { key: "v", to: "/coverage", label: "Coverage" },
  { key: "a", to: "/approvals", label: "Approvals" },
  { key: "k", to: "/tasks", label: "Tasks" },
  { key: "s", to: "/scribes", label: "Scribes" },
  { key: "p", to: "/providers", label: "Providers" },
  { key: "h", to: "/chat", label: "Chat" },
  { key: "m", to: "/metrics", label: "Metrics" },
  { key: ",", to: "/settings", label: "Settings" },
];

const mac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("[role=combobox],[role=textbox]") !== null);

export function useGlobalShortcuts({ onSearch, onHelp, allowed }: { onSearch: () => void; onHelp: () => void; allowed: (to: string) => boolean }) {
  const navigate = useNavigate();
  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || isDialogOpen()) return;
      const key = e.key.toLowerCase();
      if (pendingG && Date.now() - pendingG < 1500) {
        pendingG = 0;
        const hit = GO_TO.find((g) => g.key === key);
        if (hit && allowed(hit.to)) {
          // Capture phase: the page's own single-letter keys (the Calendar's T) don't also fire.
          e.preventDefault();
          e.stopPropagation();
          navigate(hit.to);
        }
        return;
      }
      if (key === "g" && !e.shiftKey) {
        pendingG = Date.now();
        e.stopPropagation();
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        onSearch();
      } else if (e.key === "?" && !document.querySelector("[data-shortcuts-owner]") && window.location.pathname !== "/") {
        // The Calendar ("/") shows its own list, which links the global keys too.
        e.preventDefault();
        onHelp();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate, onSearch, onHelp, allowed]);
}

function Keys({ children }: { children: string }) {
  return <kbd className="bg-muted rounded-control border px-1.5 py-0.5 font-mono text-xs whitespace-nowrap">{children}</kbd>;
}

function List({ rows }: { rows: { keys: string; does: string }[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-group gap-y-stack text-sm">
      {rows.map((s) => (
        <div key={s.keys} className="contents">
          <dt>
            <Keys>{s.keys}</Keys>
          </dt>
          <dd>{s.does}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ShortcutsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const w = useWords();
  // The company's words for the directory pages (docs/adr/0066).
  const named: Record<string, string> = { "/scribes": w.Workers, "/providers": w.Providers };
  const general = [
    { keys: mac() ? "⌘ K" : "Ctrl K", does: "Search, go to a page or ask Roster" },
    { keys: "/", does: "Search" },
    { keys: "?", does: "Show these shortcuts" },
    { keys: mac() ? "⌘ Enter" : "Ctrl Enter", does: "Save, in any form" },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dirty={false} aria-labelledby="keys-title" className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle id="keys-title">Keyboard shortcuts</DialogTitle>
        <DialogDescription>They work anywhere except while you're typing in a box.</DialogDescription>
      </DialogHeader>
      <section aria-labelledby="keys-general" className="space-y-2">
        <h3 id="keys-general" className="text-muted-foreground text-xs font-semibold">
          Everywhere
        </h3>
        <List rows={general} />
      </section>
      <section aria-labelledby="keys-go" className="space-y-2">
        <h3 id="keys-go" className="text-muted-foreground text-xs font-semibold">
          Go to a page: press G, then
        </h3>
        <List rows={GO_TO.map((g) => ({ keys: `G ${g.key === "," ? "," : g.key.toUpperCase()}`, does: named[g.to] ?? g.label }))} />
      </section>
      <section aria-labelledby="keys-cal" className="space-y-2">
        <h3 id="keys-cal" className="text-muted-foreground text-xs font-semibold">
          On the Calendar
        </h3>
        <List rows={CALENDAR_SHORTCUTS} />
      </section>
      <DialogFooter>
        <Button onClick={() => onOpenChange(false)}>Got it</Button>
      </DialogFooter>
    </Dialog>
  );
}
