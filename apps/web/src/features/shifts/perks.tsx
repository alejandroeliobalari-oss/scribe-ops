/** Shift Incentive and Precharted badges, shown wherever a Shift is offered or listed. */
import { BadgeDollarSign, FileCheck2 } from "lucide-react";
import { describeIncentive } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";

export function ShiftPerks({ s }: { s: { incentiveCents: number | null; incentiveNote: string | null; precharted: boolean } }) {
  const bonus = describeIncentive(s);
  return (
    <>
      {bonus && (
        <Badge variant="success">
          <BadgeDollarSign /> {bonus}
        </Badge>
      )}
      {s.precharted && (
        <Badge variant="info">
          <FileCheck2 /> Precharted
        </Badge>
      )}
    </>
  );
}

/** "$50" text from the form's dollars field → cents, or null when blank. */
export function dollarsToCents(v: string): number | null {
  const n = Number(v.replace(/[$,\s]/g, ""));
  return v.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}
export const centsToDollars = (c: number | null) => (c ? (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)) : "");
