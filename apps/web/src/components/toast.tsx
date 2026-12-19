import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ghostButton, toast as proToast, typeBodySm, typeLabel } from "@/components/ui/pro";

export type ToastTone = "success" | "error" | "info" | "warning";

export interface ToastOptions {
  tone?: ToastTone;
  /** One button, e.g. Undo, View or Retry (CMP7, MOT10). Pressing it closes the toast. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds on screen. Defaults: 4s, 8s for errors, 10s when there is an action. */
  duration?: number;
}

interface Toast extends Required<Pick<ToastOptions, "tone" | "duration">> {
  id: number;
  message: string;
  action?: ToastOptions["action"];
}

/** toast("Shift claimed") · toast("Couldn't save", "error") · toast("Shift moved", { action: { label: "Undo", onClick } }) */
export type ShowToast = (message: string, toneOrOptions?: ToastTone | ToastOptions) => void;

const ToastContext = createContext<ShowToast | null>(null);

const ICON = { success: CheckCircle2, error: AlertCircle, info: Info, warning: AlertTriangle } as const;
const ICON_CLASS = { success: "text-success", error: "text-destructive", info: "text-info", warning: "text-warning" } as const;

/**
 * Short confirmations after an action ("Shift claimed"). Read out by screen readers, gone after a
 * few seconds, and dismissable. One live region for the whole app.
 * CMP7: an optional action button, info and warning tones, and the timer pauses while a pointer or
 * finger is on the toast (or it has keyboard focus).
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback<ShowToast>((message, toneOrOptions) => {
    const o: ToastOptions = typeof toneOrOptions === "string" ? { tone: toneOrOptions } : (toneOrOptions ?? {});
    const tone = o.tone ?? "success";
    const duration = o.duration ?? (o.action ? 10_000 : tone === "error" ? 8000 : 4000);
    const id = ++next.current;
    setToasts((t) => [...t.slice(-2), { id, message, tone, duration, action: o.action }]);
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* On phones toasts sit above the tab bar, and above a chat composer when one is open. */}
      <div
        aria-live="polite"
        className="z-toast pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-md:[body:has([data-composer])_&]:bottom-[calc(9.5rem+env(safe-area-inset-bottom))] flex flex-col items-center gap-2 px-4 md:right-6 md:bottom-6 md:left-auto md:items-end"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast: t, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const [held, setHeld] = useState(false);
  const left = useRef(t.duration);
  const startedAt = useRef(0);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    if (held) return;
    startedAt.current = Date.now();
    const timer = window.setTimeout(() => dismissRef.current(), left.current);
    return () => {
      window.clearTimeout(timer);
      left.current = Math.max(1500, left.current - (Date.now() - startedAt.current));
    };
  }, [held]);
  const Icon = ICON[t.tone];
  return (
    <div
      role={t.tone === "error" ? "alert" : "status"}
      data-tone={t.tone}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onPointerDown={() => setHeld(true)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={cn(
        // React Bits Pro App UI toast (docs/adr/0054), laid out as a row.
        proToast,
        typeBodySm,
        "animate-in fade-in-0 slide-in-from-bottom-2 duration-base flex max-w-sm items-center gap-2.5 py-2 pr-1.5 pl-3",
      )}
    >
      <Icon className={cn("size-4 shrink-0", ICON_CLASS[t.tone])} aria-hidden />
      <span className="flex-1 py-0.5 leading-normal">{t.message}</span>
      {t.action && (
        <button
          type="button"
          onClick={() => {
            t.action!.onClick();
            onDismiss();
          }}
          className={cn(ghostButton, typeLabel, "text-link dark:text-link pointer-coarse:h-11 h-8 rounded-control px-2.5 font-semibold")}
        >
          {t.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        className={cn(ghostButton, "text-muted-foreground pointer-coarse:size-11 size-8 rounded-control")}
      >
        <X className="size-4" />
        <span className="sr-only">Dismiss</span>
      </button>
    </div>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast outside ToastProvider");
  return ctx;
}
