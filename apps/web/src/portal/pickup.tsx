/**
 * Scribe portal: Open Shifts and other Scribes' Posted Shifts at my sites.
 * Each card shows its bonus, distance from home and precharted mark as chips (PRT7), with filters
 * for Site and day. Shifts I can't take (an overlap, or a provider need I don't meet) fold into
 * "Not available to you" at the end (POR8). The action sits at the bottom right of every card
 * (POR9), Follow and "Take part of this shift" say what they do (PRT6), and once I've asked, the
 * card shows what happens next (PRT8). "For you" (SCR1, docs/adr/0049) orders the list by what I
 * follow, prefer, worked before and live near, with up to three reason chips; "Soonest" by date.
 */
import { useMemo, useState } from "react";
import { Car, ChevronDown, GraduationCap, Heart, Inbox, Lock, Sparkles, Zap } from "lucide-react";
import { byForYou, preferenceFit, type PortalPickup, type ScribePreferences } from "@scribe-ops/shared";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { PostNote, ShiftPerks } from "@/features/shifts/perks";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { FilterSheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { shiftDate } from "@/features/calendar/lib";
import { fmtDay, fmtShiftWhen, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError, usePickups, usePortalActions, useProfile } from "./api";
import { FollowProviderButton, PartialPickupButton, PickupBadges } from "./shift-tools";

/** SCR1: the Pick up order, kept on this device. */
type Order = "for_you" | "soonest";
const ORDER_KEY = "roster.portal.pickupOrder";
function useOrder(): [Order, (o: Order) => void] {
  const [order, setOrder] = useState<Order>(() => {
    try {
      return localStorage.getItem(ORDER_KEY) === "soonest" ? "soonest" : "for_you";
    } catch {
      return "for_you";
    }
  });
  return [
    order,
    (o) => {
      setOrder(o);
      try {
        localStorage.setItem(ORDER_KEY, o);
      } catch {
        /* storage blocked */
      }
    },
  ];
}

/** Overlaps and unmet shift rules (provider language and gender, credentials, training; docs/adr/0064) can't be picked up here. */
const blocked = (s: PortalPickup) => s.warnings.some((w) => w.kind === "conflict" || w.kind === "needs" || w.kind === "rule_warn" || w.kind === "rule_block");

export function PickupPage() {
  const t = useT();
  useDocumentTitle(t("Pick up"));
  return (
    <div className="space-y-4">
      <PageHeader title={t("Pick up shifts")} description={t("Open shifts, and shifts other scribes posted for someone to take.")} />
      <PickupList />
    </div>
  );
}

/** The list of shifts I could pick up. `compact` is the second column of the schedule on a computer (PRT20). */
export function PickupList({ compact }: { compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const pickups = usePickups();
  const profile = useProfile();
  const actions = usePortalActions();
  const [site, setSite] = useState("");
  const [day, setDay] = useState("");
  const [draft, setDraft] = useState({ site: "", day: "" });
  const [order, setOrder] = useOrder();
  const error = portalError(actions.claim.error ?? actions.request.error ?? actions.withdrawRequest.error);
  const all = pickups.data?.shifts ?? [];
  const sites = useMemo(() => [...new Map(all.map((s) => [s.siteId, s.siteName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const days = useMemo(() => [...new Set(all.map(shiftDate))].sort(), [all]);
  const shown = all.filter((s) => (!site || s.siteId === site) && (!day || shiftDate(s) === day));
  // The API sends soonest first; For you sorts by score, then soonest (the compact column too).
  if (order === "for_you") shown.sort(byForYou);
  const open = shown.filter((s) => !blocked(s));
  const unavailable = shown.filter(blocked);
  const dayLabel = (d: string) => fmtDay(locale, d, { weekday: "short", month: "short", day: "numeric" });
  const list = compact ? open.slice(0, 6) : open;

  return (
    <div className="space-y-3">
      {!compact && all.length > 1 && (
        <ToggleGroup aria-label="Order shifts">
          <ToggleGroupItem pressed={order === "for_you"} onClick={() => setOrder("for_you")}>
            <Sparkles aria-hidden /> For you
          </ToggleGroupItem>
          <ToggleGroupItem pressed={order === "soonest"} onClick={() => setOrder("soonest")}>
            Soonest
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      {!compact && all.length > 1 && (
        <FilterSheet
          onOpen={() => setDraft({ site, day })}
          onApply={() => {
            setSite(draft.site);
            setDay(draft.day);
          }}
          onClear={() => {
            setSite("");
            setDay("");
          }}
          chips={[
            ...(site ? [{ key: "site", label: sites.find(([id]) => id === site)?.[1] ?? "Site", onRemove: () => setSite("") }] : []),
            ...(day ? [{ key: "day", label: dayLabel(day), onRemove: () => setDay("") }] : []),
          ]}
        >
          <Field label="Site">
            <NativeSelect value={draft.site} onChange={(e) => setDraft({ ...draft, site: e.target.value })}>
              <option value="">Any site</option>
              {sites.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Day">
            <NativeSelect value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })}>
              <option value="">Any day</option>
              {days.map((d) => (
                <option key={d} value={d}>
                  {dayLabel(d)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </FilterSheet>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {pickups.isPending && <Skeleton className="m-4 h-6" />}
          {pickups.isError && <QueryError message={t("Couldn't load shifts.")} onRetry={() => pickups.refetch()} />}
          {pickups.data?.blocked === "in_training" && (
            <EmptyState icon={GraduationCap} title={t("You can pick up shifts once you start solo")}>
              {pickups.data.soloFrom ? t("That's {date}.", { date: fmtDay(locale, pickups.data.soloFrom, { weekday: "long", month: "short", day: "numeric" }) }) : undefined}
            </EmptyState>
          )}
          {(pickups.data?.blocked === "on_probation" || pickups.data?.blocked === "inactive") && (
            <EmptyState icon={Lock} title={t("Picking up shifts is paused for you")}>
              {t("Talk to your admin if you have questions.")}
            </EmptyState>
          )}
          {pickups.data && !pickups.data.blocked && open.length === 0 && (
            <EmptyState icon={Inbox} title={shown.length < all.length ? "No shifts match these filters" : t("No shifts to pick up right now")}>
              {shown.length < all.length ? "Clear a filter to see more." : t("New shifts show up here as soon as they open.")}
            </EmptyState>
          )}
          {list.map((s) => (
            <Row key={s.id} shift={s} actions={actions} prefs={profile.data?.preferences} compact={compact} />
          ))}
        </CardContent>
      </Card>
      {compact && open.length > list.length && <p className="text-muted-foreground text-xs">{open.length - list.length} more under Pick up.</p>}
      {!compact && unavailable.length > 0 && (
        <details className="group rounded-card border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-stack px-4 text-sm font-medium">
            Not available to you ({unavailable.length})
            <ChevronDown className="text-muted-foreground size-4 transition-transform duration-fast group-open:rotate-180" aria-hidden />
          </summary>
          <div className="divide-y border-t">
            {unavailable.map((s) => (
              <Row key={s.id} shift={s} actions={actions} prefs={profile.data?.preferences} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Row({ shift: s, actions, prefs, compact }: { shift: PortalPickup; actions: ReturnType<typeof usePortalActions>; prefs?: ScribePreferences; compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const fit = prefs ? preferenceFit(prefs, s) : null;
  const no = blocked(s);
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-stack gap-y-1 font-medium tabular-nums">
          {fmtShiftWhen(locale, s)}
          {s.postedBy ? (
            s.forTimeOff ? (
              <Badge variant="warning">
                <Zap /> {t("Covering for {name}", { name: s.postedBy.name })}
              </Badge>
            ) : (
              <Badge variant="open">{t("Posted by {name}", { name: s.postedBy.name })}</Badge>
            )
          ) : (
            s.fillMode === "first_claim" && (
              <Badge variant="secondary">
                <Zap /> {t("First to claim")}
              </Badge>
            )
          )}
          <PickupBadges shift={s} />
          {fit?.stated && fit.score === 1 && !s.forYou?.reasons.includes("Fits your days and hours") && (
            <Badge variant="success" title={t("Matches the days, sites and hours you prefer")}>
              <Heart /> {t("Fits your preferences")}
            </Badge>
          )}
        </div>
        <div className="text-muted-foreground text-xs">
          {s.providerName} · {s.siteName}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-inner empty:hidden">
          <ShiftPerks s={s} personalFrom={s.postedBy?.name} />
          {!no && <ForYouChips reasons={s.forYou?.reasons ?? []} />}
          {s.commuteMiles != null && !s.forYou?.reasons.some((r) => r.endsWith("mi from home")) && (
            <Badge variant="outline" title="Straight-line distance from your home ZIP code">
              <Car /> {Math.max(1, Math.round(s.commuteMiles))} mi from home
            </Badge>
          )}
        </div>
        <PostNote note={s.postNote} />
        <ShiftWarnings warnings={s.warnings} className="mt-1.5" />
        {s.myRequest?.status === "pending" && <RequestSteps />}
      </div>
      {!compact && (
        <div className={cn("flex flex-wrap items-center justify-end gap-inner", no && "opacity-90")}>
          <FollowProviderButton shift={s} />
          {!s.myRequest && <PartialPickupButton shift={s} disabled={no} />}
          <PickupAction shift={s} actions={actions} />
        </div>
      )}
      {compact && (
        <div className="flex justify-end">
          <PickupAction shift={s} actions={actions} />
        </div>
      )}
    </div>
  );
}

/** SCR1: why a shift is near the top of For you, as short chips. */
function ForYouChips({ reasons }: { reasons: string[] }) {
  if (!reasons.length) return null;
  return (
    <ul aria-label="Why it's for you" className="contents">
      {reasons.map((r) => (
        <li key={r}>
          <Badge variant="outline" className="border-brand/40 text-brand">
            <Sparkles aria-hidden /> {r}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** PRT8: what happens after Request, with the current step marked. */
function RequestSteps() {
  const steps = ["Requested", "Your chief decides", "You're told by email"];
  return (
    <ol aria-label="What happens next" className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      {steps.map((x, i) => (
        <li key={x} className="flex items-center gap-1.5" aria-current={i === 1 ? "step" : undefined}>
          {i > 0 && <span aria-hidden className="text-muted-foreground">→</span>}
          <span
            className={cn(
              "rounded-pill px-2 py-0.5",
              i === 0 && "text-muted-foreground",
              i === 1 && "selected font-medium",
              i === 2 && "text-muted-foreground",
            )}
          >
            {i === 0 ? `✓ ${x}` : x}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The Claim, Take, Request or Withdraw button for one shift; the chat's Open Shift cards use it too. */
export function PickupAction({ shift: s, actions }: { shift: PortalPickup; actions: ReturnType<typeof usePortalActions> }) {
  const toast = useToast();
  const t = useT();
  const req = s.myRequest;
  const conflict = blocked(s);
  return s.fillMode === "first_claim" && (!s.postedBy || s.forTimeOff) ? (
    <Button
      size="sm"
      disabled={conflict}
      loading={actions.claim.isPending && actions.claim.variables === s.id}
      onClick={() => actions.claim.mutate(s.id, { onSuccess: () => toast(t("It's yours. Check your email for the confirmation.")) })}
    >
      {s.forTimeOff ? t("Take shift") : t("Claim shift")}
    </Button>
  ) : req?.status === "pending" ? (
    <div className="flex items-center gap-stack">
      <Badge variant="requested">{t("Requested")}</Badge>
      <Button size="sm" variant="ghost" loading={actions.withdrawRequest.isPending && actions.withdrawRequest.variables === req.id} onClick={() => actions.withdrawRequest.mutate(req.id)}>
        {t("Withdraw")}
      </Button>
    </div>
  ) : req?.status === "denied" ? (
    <Badge variant="secondary" title={t("Your admin gave this shift to someone else")}>
      {t("Not picked")}
    </Badge>
  ) : (
    // P4: the main action on each open shift is the filled button; Follow and Take part stay quiet beside it.
    <Button
      size="sm"
      disabled={conflict}
      loading={actions.request.isPending && actions.request.variables === s.id}
      onClick={() => actions.request.mutate(s.id, { onSuccess: () => toast("Requested. Your Chief Scribe decides, and you're told by email.") })}
    >
      {t("Request shift")}
    </Button>
  );
}
