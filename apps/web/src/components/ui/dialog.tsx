import * as React from "react";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { dangerButton, dialogDescription, dialogShell, dialogTitle, ghostButton, secondaryButton, typeLabel } from "./pro";

/**
 * Dialog with the shadcn/ui look, built on the native <dialog> element
 * (focus trapping, Esc to close and the backdrop come from the browser).
 * Same parts as shadcn: Dialog, DialogContent, DialogHeader, DialogTitle,
 * DialogDescription, DialogFooter. Controlled with `open` / `onOpenChange`.
 *
 * Round 3 kit (W2):
 * - CMP1: once anything inside has been typed or changed, closing by the backdrop, Esc, the X or a
 *   swipe asks "Discard changes?" first. Pass `dirty` to control it yourself (`dirty={false}` turns it off).
 * - CMP2: the header and the DialogFooter stay pinned; only the fields scroll.
 * - CMP3: on phones it is a bottom sheet with a drag handle; swipe it down to close.
 * - MOT3: it animates out as well as in.
 * - FRM19: Ctrl or Cmd + Enter presses the footer's main button (or submits the form).
 * - PHO: `fullScreenOnPhone` opens long editors full screen on phones.
 */
type DialogProps = Omit<React.ComponentProps<"dialog">, "open"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Override the automatic "has the person changed anything" check. */
  dirty?: boolean;
  /** Long editors (shift, pattern, scribe): full screen on phones instead of a bottom sheet. */
  fullScreenOnPhone?: boolean;
};

/** True while any modal dialog is on screen (CMP4: one overlay at a time). */
export function isDialogOpen(except?: Element | null) {
  // A dialog playing its exit (inert, non-modal copy) no longer counts as open.
  return [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].some((d) => !d.inert && d !== except && !d.contains(except ?? null));
}

const EXIT_MS = 160;

/**
 * Kit controls that change a value without a native input event (picker choices, date shortcuts,
 * steppers, weekday buttons) call this so a surrounding dialog knows something was edited.
 */
export function markEdited(from: EventTarget | null) {
  if (from instanceof Element) from.dispatchEvent(new CustomEvent(EDIT_EVENT, { bubbles: true }));
}
const EDIT_EVENT = "roster:edit";

/** Search boxes, pickers' filter text and anything marked data-no-dirty don't count as edits. */
function countsAsEdit(t: EventTarget) {
  if (!(t instanceof HTMLElement)) return false;
  if (t.closest("[data-no-dirty]")) return false;
  if (t instanceof HTMLInputElement && (t.type === "search" || t.getAttribute("role") === "combobox")) return false;
  return true;
}

function Dialog({ open, onOpenChange, dirty, fullScreenOnPhone, className, children, onKeyDown, ...props }: DialogProps) {
  const ref = React.useRef<HTMLDialogElement>(null);
  // Give focus back to whatever opened the dialog once it closes.
  const opener = React.useRef<Element | null>(null);
  const [rendered, setRendered] = React.useState(open);
  const [closing, setClosing] = React.useState(false);
  const [changed, setChanged] = React.useState(false);
  const [askDiscard, setAskDiscard] = React.useState(false);
  const [drag, setDrag] = React.useState(0);
  const isDirty = dirty ?? changed;

  React.useEffect(() => {
    const el = ref.current;
    if (!el || dirty !== undefined) return;
    const on = () => setChanged(true);
    el.addEventListener(EDIT_EVENT, on);
    return () => el.removeEventListener(EDIT_EVENT, on);
  }, [dirty]);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      setRendered(true);
      setClosing(false);
      if (!el.matches(":modal")) {
        // Reopened mid-exit: drop the closing copy first.
        if (el.open) el.close();
        el.inert = false;
        opener.current = document.activeElement;
        setChanged(false);
        setAskDiscard(false);
        setDrag(0);
        el.showModal();
      }
      return;
    }
    // `open` first: it's a plain property, while :modal makes the browser work out styles, and
    // every closed dialog on a page runs this when the page first draws.
    if (!el.open || !el.matches(":modal")) return;
    // Close the modal at once, so the page is usable straight away (focus, typing, tests); then
    // MOT3: show it again as a non-modal, inert copy just long enough to play the exit.
    el.close();
    if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setRendered(false);
      return;
    }
    el.inert = true;
    el.show();
    setClosing(true);
    const t = window.setTimeout(() => {
      if (el.open) el.close();
      el.inert = false;
      setClosing(false);
      setRendered(false);
    }, EXIT_MS);
    return () => {
      window.clearTimeout(t);
      el.inert = false;
    };
  }, [open]);

  /** Every way of closing that the person didn't choose through a button goes through here. */
  const requestClose = () => {
    if (isDirty && !askDiscard) setAskDiscard(true);
    else onOpenChange(false);
  };

  // Sheet swipe-down (CMP3). Starts on the handle or header area only, so fields still scroll.
  const start = React.useRef<number | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    start.current = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (start.current == null) return;
    setDrag(Math.max(0, e.clientY - start.current));
  };
  const onPointerUp = () => {
    if (start.current == null) return;
    start.current = null;
    if (drag > 90) requestClose();
    setDrag(0);
  };

  const primaryAction = (el: HTMLElement) => {
    const form = el.querySelector("form");
    const footerBtn = [...el.querySelectorAll<HTMLButtonElement>('[data-slot="dialog-footer"] button:not(:disabled)')].pop();
    if (footerBtn) footerBtn.click();
    else form?.requestSubmit();
  };

  return (
    <dialog
      ref={ref}
      data-slot="dialog"
      data-state={closing ? "closed" : open ? "open" : "closed"}
      onCancel={(e) => {
        // Esc: same guard as the backdrop.
        e.preventDefault();
        if (askDiscard) setAskDiscard(false);
        else requestClose();
      }}
      onClose={(e) => {
        // The close event arrives a task later: if it was the exit copy being dropped on a quick
        // reopen, the dialog is already showing again and must stay open.
        if (open && !e.currentTarget.open) onOpenChange(false);
      }}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself, outside its content) closes it.
        if (e.target === e.currentTarget) requestClose();
      }}
      onInput={(e) => dirty === undefined && countsAsEdit(e.target) && setChanged(true)}
      onChange={(e) => dirty === undefined && countsAsEdit(e.target) && setChanged(true)}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.currentTarget.querySelector("input, textarea, select")) {
          e.preventDefault();
          primaryAction(e.currentTarget);
        }
      }}
      style={drag ? { translate: `0 ${drag}px`, transition: "none" } : undefined}
      className={cn(
        // React Bits Pro App UI dialog (docs/adr/0054): white body, grey footer band, hairline edge.
        dialogShell,
        "group/dialog overflow-y-auto z-dialog w-full max-w-full overscroll-contain p-0",
        "bg-white dark:bg-neutral-900",
        fullScreenOnPhone
          ? "m-0 h-dvh max-h-dvh rounded-none sm:m-auto sm:h-auto sm:max-h-[85svh] sm:max-w-lg sm:rounded-lg"
          : "rounded-sheet mx-auto mt-auto mb-0 max-h-[92svh] rounded-b-none sm:m-auto sm:max-h-[85svh] sm:max-w-lg sm:rounded-lg",
        "backdrop:bg-neutral-900/25 dark:backdrop:bg-neutral-950/60 open:animate-in open:fade-in-0 open:slide-in-from-bottom-4 sm:open:slide-in-from-bottom-0 sm:open:zoom-in-95",
        "data-[state=closed]:pointer-events-none data-[state=closed]:fixed data-[state=closed]:inset-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-4 sm:data-[state=closed]:slide-out-to-bottom-0 sm:data-[state=closed]:zoom-out-95 data-[state=closed]:backdrop:opacity-0",
        "transition-[translate] duration-base",
        className,
      )}
      {...props}
    >
      {rendered && (
        <div className="relative grid gap-4 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
          {/* Pinned strip: drag handle on phones and the close button. */}
          <div
            className="bg-white dark:bg-neutral-900 sticky top-0 z-10 -mx-5 flex h-5 touch-none items-start justify-center sm:-mx-6 sm:h-4"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {!fullScreenOnPhone && <span aria-hidden className="bg-muted-foreground/40 mt-2 h-1 w-10 rounded-full sm:hidden" />}
            <button
              type="button"
              onClick={requestClose}
              className={cn(ghostButton, "text-muted-foreground pointer-coarse:size-11 absolute top-2 right-2 size-8 rounded-control sm:top-3 sm:right-3")}
            >
              <XIcon className="size-4" />
              <span className="sr-only">Close</span>
            </button>
          </div>
          {children}
          {askDiscard && (
            <div
              role="alertdialog"
              aria-labelledby="discard-title"
              className="bg-neutral-50 dark:bg-neutral-950/40 sticky bottom-0 z-20 -mx-5 -mb-5 flex flex-wrap items-center gap-3 border-t border-neutral-900/8 dark:border-neutral-100/8 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:-mb-6 sm:px-6"
            >
              <p id="discard-title" className={cn(typeLabel, "flex-1")}>
                Discard changes? What you typed here will be lost.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setAskDiscard(false)}
                  className={cn(secondaryButton, typeLabel, "pointer-coarse:h-11 h-9 rounded-control px-3")}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className={cn(dangerButton, typeLabel, "pointer-coarse:h-11 h-9 rounded-control px-3")}
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("bg-white dark:bg-neutral-900 sticky top-5 z-[9] -mx-5 -mt-3 -mb-2 flex flex-col gap-1.5 px-5 pr-12 pb-2 text-left sm:top-4 sm:-mx-6 sm:-mt-2 sm:px-6 sm:pr-12", className)} {...props} />;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The action row. Pinned to the bottom of the dialog while the fields scroll (CMP2). */
function DialogFooter({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "bg-neutral-50 dark:bg-neutral-950/40 sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-col-reverse gap-2 border-t border-neutral-900/8 dark:border-neutral-100/8 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        "sm:-mx-6 sm:-mb-6 sm:flex-row sm:items-center sm:justify-end sm:px-6 sm:py-4",
        className,
      )}
      {...props}
    >
      {/* FRM19: the save shortcut, for mouse and keyboard users only. */}
      <span aria-hidden className="text-muted-foreground hidden text-xs pointer-fine:sm:mr-auto pointer-fine:sm:group-has-[input,textarea,select]/dialog:inline">
        {isMac ? "⌘" : "Ctrl"} Enter to save
      </span>
      {children}
    </div>
  );
}
function DialogTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="dialog-title" className={cn(dialogTitle, className)} {...props} />;
}
function DialogDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="dialog-description" className={cn(dialogDescription, className)} {...props} />;
}

/** The fields between header and footer. Optional: plain children work too. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-body" className={cn("grid gap-4", className)} {...props} />;
}

export { Dialog, DialogHeader, DialogBody, DialogFooter, DialogTitle, DialogDescription };
