/**
 * An Open Shift card in chat (docs/adr/0024). For a scribe, Pick up is the portal's own button
 * (PickupAction), fed from the Pick up list, so every rule that applies there applies here:
 * training, probation, overlaps, language and gender needs. A shift that isn't in that list
 * can't be taken by them, and the card says so.
 */
import { Link } from "react-router";
import { BadgeDollarSign, FileCheck2, Megaphone } from "lucide-react";
import type { ChatShiftCard } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { fmtShiftWhen, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { usePickups, usePortalActions } from "@/portal/api";
import { PickupAction } from "@/portal/pickup";

const STATE_LABEL: Record<ChatShiftCard["state"], string> = {
  open: "Open shift",
  posted: "Posted for pickup",
  filled: "Filled",
  cancelled: "Cancelled",
  started: "Already started",
};

export function ShiftCard({ shift: s, scribe }: { shift: ChatShiftCard; scribe: boolean }) {
  const t = useT();
  const locale = useLocale();
  const live = s.state === "open" || s.state === "posted";
  return (
    <div className={cn("bg-card text-card-foreground w-full max-w-sm rounded-card border p-3", !live && "bg-muted/50 border-dashed")}>
      <div className="flex items-center gap-inner text-xs font-medium">
        <Megaphone className={cn("size-3.5", live ? "text-link" : "text-muted-foreground")} aria-hidden />
        <span className={live ? "text-link" : "text-muted-foreground"}>{t(STATE_LABEL[s.state])}</span>
        {s.postedByName && live && <span className="text-muted-foreground">· {t("by {name}", { name: s.postedByName })}</span>}
      </div>
      <p className="mt-1 text-sm font-semibold tabular-nums">{fmtShiftWhen(locale, s)}</p>
      <p className="text-muted-foreground text-xs">
        {s.providerName} · {s.siteName}
      </p>
      {(s.incentiveCents || s.precharted) && live ? (
        <div className="mt-2 flex flex-wrap gap-inner">
          {!!s.incentiveCents && (
            <Badge variant="success">
              <BadgeDollarSign /> {t("${amount} bonus", { amount: (s.incentiveCents / 100).toFixed(s.incentiveCents % 100 ? 2 : 0) })}
            </Badge>
          )}
          {s.precharted && (
            <Badge variant="secondary">
              <FileCheck2 /> {t("Precharted")}
            </Badge>
          )}
        </div>
      ) : null}
      {live && (
        <div className="mt-3 flex items-center justify-end gap-stack">
          {s.mine ? (
            <span className="text-muted-foreground text-xs">{t("This is your shift.")}</span>
          ) : scribe ? (
            <ScribeAction id={s.id} />
          ) : (
            <Link to="/coverage#open-shifts" className="text-link text-sm font-medium underline-offset-4 hover:underline">
              {t("See in open shifts")}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function ScribeAction({ id }: { id: string }) {
  const t = useT();
  const pickups = usePickups();
  const actions = usePortalActions();
  if (pickups.isPending) return null;
  if (pickups.data?.blocked) return <span className="text-muted-foreground text-xs">{t("Picking up shifts is paused for you")}</span>;
  const shift = pickups.data?.shifts.find((p) => p.id === id);
  if (!shift) return <span className="text-muted-foreground text-xs">{t("Not available to you")}</span>;
  return <PickupAction shift={shift} actions={actions} />;
}
