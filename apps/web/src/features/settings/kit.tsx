/**
 * Small pieces every Settings card can use (UI round 3, W8):
 * - SettingSwitch + DependsOn (STG4): fields that need a switch appear, indented, only when it's on.
 * - SubHeading (STG5): a group heading inside a card in the card-heading style, not field-label style.
 * - Effect (SET4): a one-line example of what a number does.
 * - HourSelect (SET5): an hour as "7:00 AM", not a number box.
 * - Needs (SET6): why a field is unavailable, said inline with a link to fix it.
 * - DefaultNote (SET7): nothing at the default, or "Changed from 24" with a Reset link.
 * - SendTestButton (STG9): send yourself the notification or email so you see what scribes get.
 */
import * as React from "react";
import { Link } from "react-router";
import { RotateCcw, Send } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { InfoTip } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import { post } from "@/lib/api";
import { cn } from "@/lib/utils";

export function SubHeading({ children, className, as: As = "h3" }: { children: React.ReactNode; className?: string; as?: "h3" | "legend" }) {
  return <As className={cn("text-title-card mb-1 font-semibold", className)}>{children}</As>;
}

/** A labelled switch with an optional hint, as one row. The whole row is the label. */
export function SettingSwitch({
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string;
  hint?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-1 text-sm">
      <label htmlFor={id} className="min-w-0">
        {label}
      </label>
      {hint && <InfoTip id={`${id}-hint`}>{hint}</InfoTip>}
      <Switch id={id} className="ml-auto" aria-describedby={hint ? `${id}-hint` : undefined} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  );
}

/** STG4: children show only while `on`, indented under the switch they depend on. */
export function DependsOn({ on, children, className }: { on: boolean; children: React.ReactNode; className?: string }) {
  if (!on) return null;
  return <div className={cn("space-y-3 pl-5", className)}>{children}</div>;
}

/** SET4: what the number above does, as an example. */
export function Effect({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground text-xs leading-normal">{children}</p>;
}

export const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** SET5: pick an hour of the day; shows 7:00 AM, stores 7. */
export function HourSelect({ value, onValueChange, className, ...props }: Omit<React.ComponentProps<"select">, "value" | "onChange"> & { value: number; onValueChange: (h: number) => void }) {
  return (
    <NativeSelect value={value} onChange={(e) => onValueChange(Number(e.target.value))} className={cn("w-36", className)} {...props}>
      {Array.from({ length: 24 }, (_, h) => (
        <NativeSelectOption key={h} value={h}>
          {hourLabel(h)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

/** SET6: say why something is off and where to fix it. */
export function Needs({ children, to, action }: { children: React.ReactNode; to?: string; action?: string }) {
  return (
    <p className="text-muted-foreground text-xs">
      {children}
      {to && action && (
        <>
          {" "}
          <Link to={to} className="text-link font-medium underline-offset-4 hover:underline">
            {action}
          </Link>
        </>
      )}
    </p>
  );
}

/** SET7: shows the default, or that it changed with a way back. */
export function DefaultNote<T>({ value, def, onReset, format = (v: T) => String(v) }: { value: T; def: T; onReset: () => void; format?: (v: T) => string }) {
  if (value === def) return null;
  return (
    <span className="text-muted-foreground inline-flex flex-wrap items-center gap-x-1 text-xs">
      Changed from {format(def)}.
      <button type="button" onClick={onReset} className="text-link inline-flex items-center gap-0.5 font-medium underline-offset-4 hover:underline">
        <RotateCcw className="size-3" aria-hidden />
        Reset
      </button>
    </span>
  );
}

/**
 * STG9: sends you a sample of a notification or email (in the app, and by push or email if you
 * turned those on for yourself), so you see what scribes will get.
 */
export function SendTestButton({ what, title, body }: { what: string; title: string; body: string }) {
  const toast = useToast();
  const send = useMutation({ mutationFn: () => post<{ sent: number }>("/api/notifications/test", { title, body }) });
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      loading={send.isPending}
      onClick={() =>
        send.mutate(undefined, {
          onSuccess: () => toast(`Test ${what} sent to you. Check your notifications.`),
          onError: () => toast(`Couldn't send the test ${what}. Try again in a minute.`),
        })
      }
    >
      <Send /> Send me a test
    </Button>
  );
}
