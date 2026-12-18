import { useDensity, type Density } from "@/lib/density";
import { cn } from "@/lib/utils";

const OPTIONS: { value: Density; label: string; hint: string }[] = [
  { value: "compact", label: "Compact", hint: "More rows on screen, for a mouse" },
  { value: "comfortable", label: "Comfortable", hint: "Roomier rows, easier to tap" },
];

/** Picks this person's row spacing on this device (TYP10). */
export function DensityToggle({ className }: { className?: string }) {
  const [density, setDensity] = useDensity();
  return (
    <fieldset className={cn("space-y-stack", className)}>
      <legend className="text-sm font-medium">Row spacing</legend>
      <div className="flex flex-wrap gap-stack">
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={cn(
              "rounded-control flex min-h-control cursor-pointer items-start gap-stack border px-3 py-2 pointer-coarse:min-h-touch",
              density === o.value && "selected border-brand/40",
            )}
          >
            <input type="radio" name="density" value={o.value} checked={density === o.value} onChange={() => setDensity(o.value)} className="accent-primary mt-0.5 size-4" />
            <span>
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="text-muted-foreground block text-xs">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
