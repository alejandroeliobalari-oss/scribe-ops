/**
 * Peek cards (EVE2, docs/adr/0043): a small card about a scribe, provider or site, so you don't
 * have to leave the page to check a phone number or someone's next shift.
 * - With a mouse: rest on the name for a moment.
 * - On a phone, or with the keyboard: tap or press the small ⓘ button after the name.
 * The API applies the same walls as the full pages, so a name you can't open shows "Not available".
 */
import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Info, Phone } from "lucide-react";
import type { PeekKind, PeekView } from "@scribe-ops/shared";
import { InsideRowButton } from "@/components/ui/data-table";
import { get } from "@/lib/api";
import { hidePopover, placeFloating, showPopover } from "@/lib/floating";
import { cn } from "@/lib/utils";

const OPEN_DELAY = 400;
const CLOSE_DELAY = 200;
const KIND_WORD: Record<PeekKind, string> = { scribe: "profile", provider: "provider", site: "site" };

export function usePeek(kind: PeekKind, id: string, enabled: boolean) {
  return useQuery({ queryKey: ["peek", kind, id], queryFn: () => get<PeekView>(`/api/peek/${kind}/${encodeURIComponent(id)}`), enabled, staleTime: 60_000, retry: false });
}

/** Wrap a scribe, provider or site name. Children default to the name. */
export function Peek({ kind, id, name, children, className }: { kind: PeekKind; id: string | null | undefined; name: string; children?: React.ReactNode; className?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const [open, setOpen] = useState(false);
  const cardId = useId();
  const q = usePeek(kind, id ?? "", open && !!id);
  // In a phone card the whole card is one button that opens the record, so no peek button there.
  const insideButton = useContext(InsideRowButton);

  const show = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(true);
  }, []);
  const hide = useCallback((delay = CLOSE_DELAY) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), delay);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Place and show once open; place again when the content arrives (its height changes).
  useEffect(() => {
    const el = card.current;
    if (!el || !anchor.current) return;
    if (!open) return hidePopover(el);
    showPopover(el);
    placeFloating(el, anchor.current, "bottom-start");
  }, [open, q.data, q.isError]);

  if (!id || insideButton) return <>{children ?? name}</>;

  return (
    <span
      ref={anchor}
      className={cn("group/peek inline-flex max-w-full min-w-0 items-center gap-1 align-middle", className)}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setOpen(true), OPEN_DELAY);
      }}
      onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
    >
      <span className="min-w-0 truncate">{children ?? name}</span>
      <button
        type="button"
        aria-label={`About ${name}`}
        aria-expanded={open}
        aria-controls={cardId}
        data-peek-button
        onClick={(e) => {
          // Inside clickable rows: peek without opening the row.
          e.stopPropagation();
          e.preventDefault();
          if (open) setOpen(false);
          else show();
        }}
        className="text-muted-foreground hover:text-foreground relative z-[1] inline-flex size-6 shrink-0 items-center justify-center rounded-pill mouse-only:opacity-0 mouse-only:group-hover/peek:opacity-100 mouse-only:focus-visible:opacity-100 print:hidden"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
      <div
        ref={card}
        id={cardId}
        popover="auto"
        role="dialog"
        aria-label={name}
        onToggle={(e) => (e as unknown as ToggleEvent).newState === "closed" && setOpen(false)}
        onPointerEnter={() => window.clearTimeout(timer.current)}
        onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
        onClick={(e) => e.stopPropagation()}
        className="bg-popover text-popover-foreground shadow-raised w-72 max-w-[calc(100vw-1rem)] rounded-card border p-3 text-left text-sm font-normal whitespace-normal"
      >
        {open && <PeekBody kind={kind} name={name} q={q} onNavigate={() => setOpen(false)} />}
      </div>
    </span>
  );
}

function PeekBody({ kind, name, q, onNavigate }: { kind: PeekKind; name: string; q: ReturnType<typeof usePeek>; onNavigate: () => void }) {
  if (q.isPending) return <p className="text-muted-foreground" role="status">Loading {name}…</p>;
  if (q.isError || !q.data) return <p className="text-muted-foreground">Not available. It may be outside the divisions or clients you look after.</p>;
  const p = q.data;
  return (
    <div className="grid gap-inner">
      <div>
        <p className="font-semibold">{p.name}</p>
        {p.division && <p className="text-muted-foreground text-xs">{kind === "site" ? `Divisions: ${p.division}` : `${p.division} division`}</p>}
      </div>
      {p.phone && (
        <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className="text-link inline-flex items-center gap-inner">
          <Phone className="size-3.5" aria-hidden /> {p.phone}
        </a>
      )}
      <p className="flex items-start gap-inner">
        <CalendarDays className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden />
        {p.nextShift ? (
          <span>
            <span className="text-muted-foreground">Next shift: </span>
            {p.nextShift.label}
          </span>
        ) : (
          <span className="text-muted-foreground">No shifts in the next 60 days.</span>
        )}
      </p>
      {p.facts.length > 0 && <p className="text-muted-foreground text-xs">{p.facts.join(" · ")}</p>}
      <Link to={p.href} onClick={onNavigate} className="text-link text-sm font-medium underline-offset-4 hover:underline">
        Open {KIND_WORD[kind]}
      </Link>
    </div>
  );
}
