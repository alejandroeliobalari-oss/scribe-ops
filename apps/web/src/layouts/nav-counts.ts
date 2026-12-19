/**
 * Badge counts in the nav (NAV3) and the window title (SHL13), from the Today summary the Today
 * page already loads (one request, refreshed every minute and on every shift change) and the
 * Review count. Coverage counts open shifts starting soon; Approvals counts everything waiting.
 */
import { usePendingCount } from "@/components/assistant/api";
import { useToday } from "@/features/manager-ai/api";
import type { NavCount } from "@/routes/nav";

export type NavCounts = Record<NavCount, number>;

export function useNavCounts(canReview: boolean): NavCounts {
  const today = useToday().data;
  const review = usePendingCount();
  const by = (key: string) => today?.approvals.find((a) => a.key === key)?.count ?? 0;
  const approvals = (today?.approvals ?? []).filter((a) => a.key !== "review" && a.key !== "scribe_changes").reduce((n, a) => n + a.count, 0);
  return {
    approvals,
    coverage: today?.openSoon.length ?? 0,
    time_cards: by("time_cards"),
    change_requests: by("scribe_changes"),
    review: canReview ? (review.data?.pending ?? 0) : 0,
  };
}

/** What each badge says to a screen reader. */
export const COUNT_WORDS: Record<NavCount, string> = {
  approvals: "waiting for approval",
  coverage: "open in the next 48 hours",
  time_cards: "corrections waiting",
  change_requests: "profile changes waiting",
  review: "suggested changes waiting",
};
