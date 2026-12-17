/** Scribe portal: Open Shifts and other Scribes' Posted Shifts at my sites. */
import { GraduationCap, Heart, Inbox, Lock, Zap } from "lucide-react";
import {
  preferenceFit,
  type PortalPickup,
  type ScribePreferences,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { hasPerks, PostNote, ShiftPerks } from "@/features/shifts/perks";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtDay, fmtShiftWhen, useLocale, useT } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError, usePickups, usePortalActions, useProfile } from "./api";
import {
  FollowProviderButton,
  PartialPickupButton,
  PickupBadges,
} from "./shift-tools";

export function PickupPage() {
  const t = useT();
  const locale = useLocale();
  useDocumentTitle(t("Pick up"));
  const pickups = usePickups();
  const profile = useProfile();
  const actions = usePortalActions();
  const error = portalError(
    actions.claim.error ??
      actions.request.error ??
      actions.withdrawRequest.error,
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title={t("Pick up shifts")}
        description={t(
          "Open shifts, and shifts other scribes posted for someone to take.",
        )}
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {pickups.isPending && <Skeleton className="m-4 h-6" />}
          {pickups.isError && (
            <QueryError
              message={t("Couldn't load shifts.")}
              onRetry={() => pickups.refetch()}
            />
          )}
          {pickups.data?.blocked === "in_training" && (
            <EmptyState
              icon={GraduationCap}
              title={t("You can pick up shifts once you start solo")}
            >
              {pickups.data.soloFrom
                ? t("That's {date}.", {
                    date: fmtDay(locale, pickups.data.soloFrom, {
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                    }),
                  })
                : undefined}
            </EmptyState>
          )}
          {(pickups.data?.blocked === "on_probation" ||
            pickups.data?.blocked === "inactive") && (
            <EmptyState
              icon={Lock}
              title={t("Picking up shifts is paused for you")}
            >
              {t("Talk to your admin if you have questions.")}
            </EmptyState>
          )}
          {pickups.data &&
            !pickups.data.blocked &&
            pickups.data.shifts.length === 0 && (
              <EmptyState
                icon={Inbox}
                title={t("Nothing to pick up right now")}
              >
                {t("New shifts show up here as soon as they open.")}
              </EmptyState>
            )}
          {pickups.data?.shifts.map((s) => (
            <Row
              key={s.id}
              shift={s}
              actions={actions}
              prefs={profile.data?.preferences}
            />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Row({
  shift: s,
  actions,
  prefs,
}: {
  shift: PortalPickup;
  actions: ReturnType<typeof usePortalActions>;
  prefs?: ScribePreferences;
}) {
  const toast = useToast();
  const t = useT();
  const locale = useLocale();
  const req = s.myRequest;
  // Overlaps and unmet provider needs (language, gender) can't be picked up here.
  const conflict = s.warnings.some(
    (w) => w.kind === "conflict" || w.kind === "needs",
  );
  const fit = prefs ? preferenceFit(prefs, s) : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
          {fmtShiftWhen(locale, s)}
          {s.postedBy ? (
            s.forTimeOff ? (
              <Badge variant="warning">
                <Zap /> {t("Covering for {name}", { name: s.postedBy.name })}
              </Badge>
            ) : (
              <Badge variant="info">
                {t("Posted by {name}", { name: s.postedBy.name })}
              </Badge>
            )
          ) : (
            s.fillMode === "first_claim" && (
              <Badge variant="secondary">
                <Zap /> {t("First to claim")}
              </Badge>
            )
          )}
          <PickupBadges shift={s} />
          {fit?.stated && fit.score === 1 && (
            <Badge
              variant="success"
              title={t("Matches the days, sites and hours you prefer")}
            >
              <Heart /> {t("Fits your preferences")}
            </Badge>
          )}
        </div>
        <div className="text-muted-foreground text-xs">
          {s.providerName} · {s.siteName}
        </div>
        {hasPerks(s) && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <ShiftPerks s={s} personalFrom={s.postedBy?.name} />
          </div>
        )}
        <PostNote note={s.postNote} />
        <ShiftWarnings warnings={s.warnings} className="mt-1.5" />
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
        <FollowProviderButton shift={s} />
        {!req && <PartialPickupButton shift={s} disabled={conflict} />}
        {s.fillMode === "first_claim" && (!s.postedBy || s.forTimeOff) ? (
          <Button
            size="sm"
            disabled={conflict}
            loading={
              actions.claim.isPending && actions.claim.variables === s.id
            }
            onClick={() =>
              actions.claim.mutate(s.id, {
                onSuccess: () =>
                  toast(
                    t("It's yours. Check your email for the confirmation."),
                  ),
              })
            }
          >
            {s.forTimeOff ? t("Take shift") : t("Claim shift")}
          </Button>
        ) : req?.status === "pending" ? (
          <div className="flex items-center gap-2">
            <Badge variant="info">{t("Requested")}</Badge>
            <Button
              size="sm"
              variant="ghost"
              loading={
                actions.withdrawRequest.isPending &&
                actions.withdrawRequest.variables === req.id
              }
              onClick={() => actions.withdrawRequest.mutate(req.id)}
            >
              {t("Withdraw")}
            </Button>
          </div>
        ) : req?.status === "denied" ? (
          <Badge
            variant="secondary"
            title={t("Your admin gave this shift to someone else")}
          >
            {t("Not picked")}
          </Badge>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={conflict}
            loading={
              actions.request.isPending && actions.request.variables === s.id
            }
            onClick={() =>
              actions.request.mutate(s.id, {
                onSuccess: () =>
                  toast(
                    t(
                      "Requested. You'll get an email if your admin gives it to you.",
                    ),
                  ),
              })
            }
          >
            {t("Request shift")}
          </Button>
        )}
      </div>
    </div>
  );
}
