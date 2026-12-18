/**
 * Undo the last calendar change (SCH13). Every calendar edit hands its undo snapshot here;
 * a bar with Undo shows for 10 seconds (Ctrl/Cmd+Z works too while it shows).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Undo2, X } from "lucide-react";
import type { UndoInput } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { errorMessage } from "./lib";
import { useRefreshShifts } from "./api";

interface Pending {
  id: number;
  message: string;
  undo: UndoInput;
}

const UndoContext = createContext<((message: string, undo: UndoInput) => void) | null>(null);

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const next = useRef(0);
  const toast = useToast();
  const refresh = useRefreshShifts();

  const offer = useCallback((message: string, undo: UndoInput) => {
    const empty = !(undo.restore?.length || undo.removeIds?.length);
    setPending(empty ? null : { id: ++next.current, message, undo });
  }, []);

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending((p) => (p?.id === pending.id ? null : p)), 10_000);
    return () => clearTimeout(t);
  }, [pending]);

  const run = useCallback(async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await post("/api/calendar/undo", pending.undo);
      toast("Change undone.");
      setPending(null);
      refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }, [pending, busy, toast, refresh]);

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !t.closest("input, textarea, select, [contenteditable]")) {
        e.preventDefault();
        void run();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, run]);

  return (
    <UndoContext.Provider value={offer}>
      {children}
      {pending && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-dialog flex justify-center px-4 md:bottom-6">
          <div role="status" className="bg-foreground text-background pointer-events-auto flex items-center gap-stack rounded-card py-1.5 pr-1.5 pl-4 text-sm shadow-modal">
            <span>{pending.message}</span>
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void run()} title="Undo (Ctrl+Z)">
              <Undo2 /> Undo
            </Button>
            <button type="button" onClick={() => setPending(null)} className="hover:bg-background/15 inline-flex size-7 items-center justify-center rounded-control">
              <X className="size-3.5" />
              <span className="sr-only">Dismiss</span>
            </button>
          </div>
        </div>
      )}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  const ctx = useContext(UndoContext);
  if (!ctx) throw new Error("useUndo outside UndoProvider");
  return ctx;
}
