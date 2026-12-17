/**
 * What to know before taking a Shift, as badges: the company's Shift Incentive, a Scribe's
 * Personal Incentive (their own money, styled apart from company bonuses), Precharted, and
 * the Provider's language and gender preference (information only, docs/adr/0012).
 */
import { BadgeDollarSign, FileCheck2, HandCoins, House, Languages, MessageSquareText, UserRound } from "lucide-react";
import { describeIncentive, describePersonalIncentive, GENDER_PREFERENCE_LABEL } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";

export interface PerkFields {
  incentiveCents: number | null;
  incentiveNote: string | null;
  precharted: boolean;
  /** Virtual (remote) Shift (SCH6). */
  remote?: boolean;
  personalIncentiveCents?: number | null;
  language?: string | null;
  genderPreference?: "female" | "male" | null;
}

export function ShiftPerks({ s, personalFrom }: { s: PerkFields; personalFrom?: string | null }) {
  const bonus = describeIncentive(s);
  const personal = describePersonalIncentive(s.personalIncentiveCents, personalFrom);
  return (
    <>
      {bonus && (
        <Badge variant="success" title="Bonus paid by the company">
          <BadgeDollarSign /> {bonus}
        </Badge>
      )}
      {personal && (
        <Badge variant="outline" className="border-dashed border-amber-500/70 text-amber-800 dark:text-amber-300" title="Paid by the scribe personally, not by the company">
          <HandCoins /> {personal}
        </Badge>
      )}
      {s.precharted && (
        <Badge variant="info">
          <FileCheck2 /> Precharted
        </Badge>
      )}
      {s.remote && (
        <Badge variant="secondary" title="Worked from home: no site to go to">
          <House /> Remote
        </Badge>
      )}
      {s.language && (
        <Badge variant="secondary" title="Language the provider needs">
          <Languages /> {s.language}
        </Badge>
      )}
      {s.genderPreference && (
        <Badge variant="secondary" title="Provider preference, for your information">
          <UserRound /> {GENDER_PREFERENCE_LABEL[s.genderPreference]}
        </Badge>
      )}
    </>
  );
}

export const hasPerks = (s: PerkFields) =>
  !!(s.incentiveCents || s.precharted || s.remote || s.personalIncentiveCents || s.language || s.genderPreference);

/** The poster's note to whoever covers the Shift. */
export function PostNote({ note }: { note: string | null | undefined }) {
  if (!note) return null;
  return (
    <p className="text-muted-foreground mt-1 flex items-start gap-1.5 text-xs">
      <MessageSquareText className="mt-px size-3.5 shrink-0" aria-hidden /> {note}
    </p>
  );
}

/** "$50" text from the form's dollars field → cents, or null when blank. */
export function dollarsToCents(v: string): number | null {
  const n = Number(v.replace(/[$,\s]/g, ""));
  return v.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}
export const centsToDollars = (c: number | null) => (c ? (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)) : "");
