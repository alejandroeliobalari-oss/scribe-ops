import * as React from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * FRM7: a button that explains instead of fading. While something is missing it stays pressable;
 * pressing it shows why under the button (and to screen readers) instead of doing nothing.
 *
 *   <ReasonButton missing={!title ? "Add a title first." : null} onClick={save}>Add task</ReasonButton>
 */
export function ReasonButton({
  missing,
  onClick,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & {
  /** Why it can't run yet, in a sentence. null or "" when it can. */
  missing: string | null | undefined;
}) {
  const [shown, setShown] = React.useState(false);
  const id = React.useId();
  React.useEffect(() => {
    if (!missing) setShown(false);
  }, [missing]);
  return (
    <span className={cn("inline-flex flex-col items-start gap-1", className)}>
      <Button
        {...props}
        aria-disabled={missing ? true : undefined}
        aria-describedby={missing && shown ? id : props["aria-describedby"]}
        className={cn(missing && "opacity-60")}
        onClick={(e) => {
          if (missing) {
            e.preventDefault();
            setShown(true);
            return;
          }
          onClick?.(e);
        }}
      >
        {children}
      </Button>
      <span id={id} role="status" className="text-muted-foreground inline-flex items-start gap-1 text-xs">
        {missing && shown && (
          <>
            <Info className="mt-px size-3.5 shrink-0" aria-hidden />
            {missing}
          </>
        )}
      </span>
    </span>
  );
}
