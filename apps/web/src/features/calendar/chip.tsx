/**
 * One Shift on the calendar (UI round 3, W4). Short times, the provider's last name, a Site dot and
 * code (CAL1, CAL2), so a chip fits without cutting; a one-line form for the compact week (CLV12);
 * a hover card with the scribe's phone, the provider's specialty and notes (CAL5); long-press or
 * right-click for quick actions (PHO10); ended shifts dimmed (CLV10); drafts hatched (CLV15).
 */
import { useChangedIds } from "@/features/follow-up/changes";
import { useCallback, useEffect, useRef } from "react";
import { BadgeDollarSign, Check, FileCheck2, House, Repeat } from "lucide-react";
import { describeIncentive, type ShiftView } from "@scribe-ops/shared";
import { hidePopover, placeFloating, showPopover, useLongPress } from "@/lib/floating";
import { cn } from "@/lib/utils";
import { formatRange, lastName, shiftDate, shortRange, siteCode } from "./lib";

export const DRAG_TYPE = "application/x-roster-shift";

/** Drafts read as drafts (CLV15): a grey diagonal hatch plus a dashed edge, never color alone. */
export const DRAFT_HATCH =
  "bg-[image:repeating-linear-gradient(135deg,transparent_0_5px,color-mix(in_oklch,var(--status-draft-foreground)_16%,transparent)_5px_7px)]";

export type Density = "comfortable" | "compact";

/** Shared by every view: what clicking, selecting, dragging and pressing a Shift does. */
export interface ShiftActions {
  onOpen: (s: ShiftView) => void;
  /** Select mode: clicks toggle selection instead of opening. Shift-click selects a range (CLV13). */
  selecting?: boolean;
  selected?: ReadonlySet<string>;
  onToggle?: (s: ShiftView, range: boolean) => void;
  /** Shift to point at, e.g. while its row in the Open shifts panel is hovered. */
  highlightId?: string | null;
  /** Assigned shifts a scribe posted for pickup → short label ("Posted"), so they read as unfilled too. */
  posted?: ReadonlyMap<string, string>;
  /** Long-press or right-click: the quick actions menu at that point (PHO10). */
  onMenu?: (s: ShiftView, at: { clientX: number; clientY: number }) => void;
  density?: Density;
  /** Site id → dot color class (CAL2). */
  siteColor?: ReadonlyMap<string, string>;
  /** Extra facts for the hover card (CAL5). */
  details?: (s: ShiftView) => { scribePhone?: string | null; providerSpecialty?: string | null };
  /** Drag in progress (CLV14): which shift, so days can show where it may go. */
  onDragStart?: (s: ShiftView) => void;
  onDragEnd?: () => void;
  /** Shift picked up with the keyboard to move (ACC5). */
  pickedId?: string | null;
  /** Now, for dimming shifts that have ended (CLV10). */
  nowMs?: number;
}

/** The parts of a shift that the short chip text leaves out, read after it (WCAG 2.5.3: the name keeps the visible text). */
export function shiftDetails(s: ShiftView) {
  const who = s.status === "open" ? "open, no scribe" : s.status === "cancelled" ? "cancelled" : `scribe ${s.scribeName}`;
  const perks = [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null, s.remote ? "remote" : null, s.draft ? "not published" : null]
    .filter(Boolean)
    .join(", ");
  return `${formatRange(s)}, ${s.providerName}, ${s.siteName}, ${who}${perks ? `, ${perks}` : ""}`;
}

/** A plain-text summary of one shift (menus, announcements). */
export function shiftLabel(s: ShiftView) {
  const who = s.status === "open" ? "open, no scribe" : s.status === "cancelled" ? "cancelled" : `scribe ${s.scribeName}`;
  const perks = [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null, s.remote ? "remote" : null, s.draft ? "draft, not published" : null]
    .filter(Boolean)
    .join(", ");
  return `${shortRange(s)}, ${formatRange(s)}, ${s.providerName}, ${s.siteName} (${siteCode(s.siteName)}), ${who}${perks ? `, ${perks}` : ""}`;
}

/** The hover card: mouse hover (after a moment) or keyboard focus; never on touch, where a long press opens the menu. */
function useHoverCard(side: "top" | "bottom" = "bottom") {
  const card = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const timer = useRef(0);
  const open = useCallback(
    (delay: number) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!card.current || !anchor.current?.isConnected) return;
        showPopover(card.current);
        placeFloating(card.current, anchor.current, side);
      }, delay);
    },
    [side],
  );
  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    hidePopover(card.current);
  }, []);
  useEffect(() => close, [close]);
  return { card, anchor, open, close };
}

export function ShiftChip({ shift, actions, compact, row }: { shift: ShiftView; actions: ShiftActions; compact?: "site" | "provider"; row?: string }) {
  const open = shift.status === "open";
  const cancelled = shift.status === "cancelled";
  const isSelected = actions.selected?.has(shift.id) ?? false;
  const highlighted = actions.highlightId === shift.id;
  const picked = actions.pickedId === shift.id;
  const posted = !open && !cancelled ? actions.posted?.get(shift.id) : undefined;
  const ended = actions.nowMs !== undefined && Date.parse(shift.endsAt) < actions.nowMs;
  const dense = actions.density === "compact";
  const dot = actions.siteColor?.get(shift.siteId);
  const hover = useHoverCard();
  // Changed since I last looked at the Calendar (EVE3): a small dot in the corner.
  const changed = useChangedIds().has(shift.id);
  const long = useLongPress((p) => actions.onMenu?.(shift, p));
  const extra = actions.details?.(shift);
  const who = open ? "Open" : cancelled ? "Cancelled" : lastName(shift.scribeName);
  // Wide chips (phones, day columns with room) show full names; narrow ones the short forms (CAL1).
  const fullWho = open ? "Open" : cancelled ? "Cancelled" : (shift.scribeName ?? "");
  const both = (short: string, full: string) => (
    <>
      <span className="@min-[14rem]:hidden">{short}</span>
      <span className="hidden @min-[14rem]:inline">{full}</span>
    </>
  );
  const perkIcons = (
    <>
      {shift.patternId && <Repeat className="text-muted-foreground size-3 shrink-0" aria-hidden />}
      {shift.incentiveCents ? <BadgeDollarSign className="text-success size-3.5 shrink-0" aria-hidden /> : null}
      {shift.precharted && <FileCheck2 className="text-info size-3.5 shrink-0" aria-hidden />}
      {shift.remote && <House className="text-muted-foreground size-3.5 shrink-0" aria-hidden />}
    </>
  );
  const siteTag = (
    <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5">
      <span className={cn("inline-block size-2 rounded-pill", dot ?? "bg-muted-foreground/50")} aria-hidden />
      {/* Narrow columns keep the dot and drop the code, so the scribe's name has room. */}
      <span className="@max-[7.5rem]:hidden">{both(siteCode(shift.siteName), shift.siteName)}</span>
    </span>
  );
  return (
    <>
      <button
        type="button"
        ref={(el) => {
          hover.anchor.current = el;
        }}
        data-shift-id={shift.id}
        data-day={shiftDate(shift)}
        data-row={row ?? ""}
        aria-pressed={actions.selecting ? isSelected : undefined}
        aria-describedby={`${shift.id}-card`}
        onClick={(e) => {
          hover.close();
          if (actions.selecting) actions.onToggle?.(shift, e.shiftKey);
          else actions.onOpen(shift);
        }}
        draggable={!cancelled && !actions.selecting}
        onDragStart={(e) => {
          hover.close();
          e.dataTransfer.setData(DRAG_TYPE, shift.id);
          e.dataTransfer.effectAllowed = "move";
          actions.onDragStart?.(shift);
        }}
        onDragEnd={() => actions.onDragEnd?.()}
        onPointerEnter={(e) => e.pointerType === "mouse" && hover.open(450)}
        onPointerLeave={hover.close}
        onPointerDown={(e) => {
          hover.close();
          if (actions.onMenu) long.onPointerDown(e);
        }}
        onPointerMove={long.onPointerMove}
        onPointerUp={long.onPointerUp}
        onPointerCancel={long.onPointerCancel}
        onContextMenu={(e) => {
          if (!actions.onMenu) return;
          e.preventDefault();
          hover.close();
          // Touch: the long-press timer already opened it.
          if ((e.nativeEvent as PointerEvent).pointerType && (e.nativeEvent as PointerEvent).pointerType !== "mouse") return;
          actions.onMenu(shift, e);
        }}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && hover.open(150)}
        onBlur={hover.close}
        onKeyDown={(e) => e.key === "Escape" && hover.close()}
        className={cn(
          "@container bg-card hover:border-foreground/25 relative w-full min-w-0 rounded-control border border-l-[3px] text-left text-xs transition-[colors,opacity] select-none [-webkit-touch-callout:none]",
          dense ? "px-1.5 py-0.5" : "px-2 py-1",
          !cancelled && !actions.selecting && "cursor-grab active:cursor-grabbing",
          "border-l-status-assigned-foreground/70",
          open && "border-status-open-foreground/40 border-l-status-open-foreground bg-status-open",
          cancelled && "bg-muted/60 border-l-muted-foreground/40 border-dashed text-muted-foreground",
          shift.draft && !cancelled && cn(DRAFT_HATCH, "border-dashed border-status-draft-foreground/60"),
          posted && "border-info/50 border-l-info bg-info/5",
          // Dimmed with muted colors, not opacity: half-faded text fails contrast (axe, WCAG 1.4.3).
          ended && !isSelected && !highlighted && "bg-muted/60 border-l-muted-foreground/40 text-muted-foreground [&_*]:text-muted-foreground",
          isSelected && "selected border-brand",
          highlighted && !isSelected && "ring-warning ring-2 ring-offset-1 ring-offset-background z-sticky",
          picked && "ring-brand ring-2 ring-offset-1 ring-offset-background z-sticky",
        )}
      >
        {isSelected && (
          <span className="bg-brand text-brand-foreground absolute -top-1.5 -right-1.5 inline-flex size-4 items-center justify-center rounded-pill" aria-hidden>
            <Check className="size-3" />
          </span>
        )}
        {dense ? (
          <span className={cn("flex min-w-0 items-center gap-inner tabular-nums", cancelled && "line-through")}>
            <span className="font-medium whitespace-nowrap">{shortRange(shift)}</span>
            <span className="truncate">{compact === "site" ? siteCode(shift.siteName) : lastName(shift.providerName)}</span>
            <span className="text-muted-foreground" aria-hidden>
              ·
            </span>
            <span className={cn("truncate", open && "text-status-open-foreground font-medium")}>{who}</span>
            {shift.draft && !cancelled && <span className="text-status-draft-foreground ml-auto shrink-0 font-semibold">D</span>}
          </span>
        ) : (
          <>
            {/* Critique R7: in a narrow column the provider drops under the time instead of being cut to "P.". */}
            <span className={cn("flex min-w-0 flex-wrap items-center gap-x-inner font-medium tabular-nums", cancelled && "line-through")}>
              <span className="whitespace-nowrap">{shortRange(shift)}</span>
              {compact !== "site" && <span className="min-w-0 truncate font-normal">{both(lastName(shift.providerName), shift.providerName)}</span>}
              {perkIcons}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-inner">
              {compact !== "provider" && siteTag}
              <span className={cn("min-w-0 truncate", open && "text-status-open-foreground font-medium")}>{both(who, fullWho)}</span>
              {posted && <span className="text-info-foreground ml-auto shrink-0 font-semibold">{posted}</span>}
              {shift.draft && !cancelled && <span className="text-status-draft-foreground ml-auto shrink-0 font-semibold">Draft</span>}
            </span>
          </>
        )}
        <span className="sr-only">: {shiftDetails(shift)}</span>
        {changed && !isSelected && (
          <span className="bg-primary absolute -top-1 -right-1 size-2.5 rounded-pill ring-2 ring-background" title="Changed since you last looked">
            <span className="sr-only">, changed since you last looked</span>
          </span>
        )}
      </button>
      <div ref={hover.card} id={`${shift.id}-card`} role="tooltip" popover="manual" className="bg-popover text-popover-foreground shadow-raised inset-auto m-0 w-64 rounded-md border p-3 text-xs">
        <p className="font-semibold tabular-nums">
          {formatRange(shift)} · {shift.siteName}
        </p>
        <p className="mt-1">
          {shift.providerName}
          {extra?.providerSpecialty ? <span className="text-muted-foreground">, {extra.providerSpecialty}</span> : null}
        </p>
        <p className="mt-0.5">
          {open ? "Open, no scribe yet" : cancelled ? "Cancelled" : shift.scribeName}
          {!open && !cancelled && extra?.scribePhone ? <span className="text-muted-foreground tabular-nums"> · {extra.scribePhone}</span> : null}
        </p>
        {shift.notes && <p className="text-muted-foreground mt-1.5 line-clamp-3 border-t pt-1.5">{shift.notes}</p>}
        {shift.draft && <p className="text-status-draft-foreground mt-1.5 font-medium">Draft: scribes don't see it yet</p>}
      </div>
    </>
  );
}
