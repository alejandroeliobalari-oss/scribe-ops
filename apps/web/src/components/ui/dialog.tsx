import * as React from "react";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Dialog with the shadcn/ui look, built on the native <dialog> element
 * (focus trapping, Esc to close and the backdrop come from the browser).
 * Same parts as shadcn: Dialog, DialogContent, DialogHeader, DialogTitle,
 * DialogDescription, DialogFooter. Controlled with `open` / `onOpenChange`.
 * Long forms scroll inside the dialog; on phones it sits at the bottom of the screen.
 */
function Dialog({
  open,
  onOpenChange,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"dialog">, "open"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  // Give focus back to whatever opened the dialog once it closes.
  const opener = React.useRef<Element | null>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      opener.current = document.activeElement;
      el.showModal();
    }
    if (!open && el.open) {
      el.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      data-slot="dialog"
      onClose={() => onOpenChange(false)}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself, outside its content) closes it.
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
      className={cn(
        "bg-background text-foreground w-full max-w-full overscroll-contain rounded-t-xl border p-0 shadow-lg",
        "mx-auto mt-auto mb-0 max-h-[92svh] sm:m-auto sm:max-h-[85svh] sm:max-w-lg sm:rounded-lg",
        "backdrop:bg-black/50 open:animate-in open:fade-in-0 open:slide-in-from-bottom-4 sm:open:slide-in-from-bottom-0 sm:open:zoom-in-95",
        className,
      )}
      {...props}
    >
      {open && (
        <div className="relative grid gap-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
          {children}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-md transition-colors focus-visible:ring-[3px] focus-visible:outline-none sm:top-4 sm:right-4"
          >
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </button>
        </div>
      )}
    </dialog>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5 pr-8 text-left", className)} {...props} />;
}
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end", className)} {...props} />;
}
function DialogTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="dialog-title" className={cn("text-lg leading-tight font-semibold tracking-tight", className)} {...props} />;
}
function DialogDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="dialog-description" className={cn("text-muted-foreground text-sm", className)} {...props} />;
}

export { Dialog, DialogHeader, DialogFooter, DialogTitle, DialogDescription };
