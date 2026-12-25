import { Info } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * The one place for secondary help: a small info button beside the title or label it explains.
 * Opens on hover, keyboard focus, click and tap. Use it only for what people can act without;
 * errors, consequences and privacy notices stay on the page.
 */
export function InfoTip({ children, id, label = "More info", className }: { children: React.ReactNode; id?: string; label?: string; className?: string }) {
  return (
    <Tooltip content={children} id={id} tap>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "text-muted-foreground hover:text-foreground relative -my-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full align-middle after:absolute after:inset-0 after:content-[''] pointer-coarse:after:-inset-2.5",
          className,
        )}
      >
        <Info className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}
