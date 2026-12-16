import * as React from "react";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Dialog with the shadcn/ui look, built on the native <dialog> element
 * (focus trapping, Esc to close and the backdrop come from the browser).
 * Same parts as shadcn: Dialog, DialogContent, DialogHeader, DialogTitle,
 * DialogDescription, DialogFooter. Controlled with `open` / `onOpenChange`.
 */
function Dialog({
  open,
  onOpenChange,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"dialog">, "open"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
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
        "bg-background text-foreground m-auto w-full max-w-[calc(100%-2rem)] rounded-lg border p-0 shadow-lg sm:max-w-lg",
        "backdrop:bg-black/50 open:animate-in open:fade-in-0 open:zoom-in-95",
        className,
      )}
      {...props}
    >
      {open && (
        <div className="relative grid gap-4 p-6">
          {children}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="ring-offset-background focus-visible:ring-ring/50 absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus-visible:ring-[3px] focus-visible:outline-none"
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
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5 pr-6 text-left", className)} {...props} />;
}
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />;
}
function DialogTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="dialog-title" className={cn("text-lg leading-none font-semibold", className)} {...props} />;
}
function DialogDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="dialog-description" className={cn("text-muted-foreground text-sm", className)} {...props} />;
}

export { Dialog, DialogHeader, DialogFooter, DialogTitle, DialogDescription };
