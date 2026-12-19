/**
 * Recent and pinned records (EVE4, docs/adr/0043): the last 10 scribes, providers, shifts and
 * clients opened, kept on this device per person (nav-prefs), shown in the command bar and the
 * account menu; any of them can be pinned to the top of the menu.
 */
import { useEffect } from "react";
import { Link } from "react-router";
import { CalendarDays, Hospital, Pin, PinOff, Stethoscope, Users, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/format";
import { addRecord, isRecordPinned, recordKey, setCurrentRecord, togglePinnedRecord, useNavPrefs, type RecordKind, type RecordRef } from "@/layouts/nav-prefs";
import { dateFormat } from "@scribe-ops/shared";

export const RECORD_ICON: Record<RecordKind, LucideIcon> = { scribe: Users, provider: Stethoscope, shift: CalendarDays, client: Hospital };
export const RECORD_KIND_LABEL: Record<RecordKind, string> = { scribe: "Scribe", provider: "Provider", shift: "Shift", client: "Client" };

/**
 * Call on a page or panel that shows one record: it goes to the top of Recent, and the command
 * bar offers to pin it while it's on screen. Pass null while it's loading.
 */
export function useRememberRecord(r: Omit<RecordRef, "at"> | null) {
  const key = r ? `${recordKey(r)}|${r.title}|${r.to}` : "";
  useEffect(() => {
    if (!r) return;
    addRecord(r);
    setCurrentRecord(r);
    return () => setCurrentRecord(null);
    // The key covers every field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** "Pin to menu" / "Unpin" for the record on screen. */
export function PinRecordButton({ record, className }: { record: Omit<RecordRef, "at">; className?: string }) {
  const prefs = useNavPrefs();
  const toast = useToast();
  const pinned = isRecordPinned(prefs, record);
  return (
    <Button
      variant="outline"
      size="sm"
      className={className}
      aria-pressed={pinned}
      onClick={() => {
        togglePinnedRecord(record);
        toast(pinned ? `${record.title} is no longer pinned.` : `${record.title} is pinned to the top of the menu.`);
      }}
    >
      {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />} {pinned ? "Unpin" : "Pin to menu"}
    </Button>
  );
}

/** The account menu's Recent list: each record links to its page and can be pinned. */
export function RecentRecords({ onNavigate }: { onNavigate: () => void }) {
  const prefs = useNavPrefs();
  const list = prefs.records;
  return (
    <section aria-labelledby="acct-recent" className="border-t pt-2">
      <h3 id="acct-recent" className="text-muted-foreground px-0 pb-1 text-xs font-medium">
        Recent
      </h3>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm">Scribes, providers, shifts and clients you open show here.</p>
      ) : (
        <ul className="-mx-2 max-h-56 overflow-y-auto">
          {list.map((r) => {
            const Icon = RECORD_ICON[r.kind];
            const pinned = isRecordPinned(prefs, r);
            return (
              <li key={recordKey(r)} className="flex items-center">
                <Link
                  to={r.to}
                  onClick={onNavigate}
                  className="hover:bg-accent flex min-h-10 min-w-0 flex-1 items-center gap-stack rounded-control px-2 text-sm pointer-coarse:min-h-touch"
                >
                  <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
                  <span className="truncate">{r.title}</span>
                  <span className="text-muted-foreground ml-auto shrink-0 text-xs">{RECORD_KIND_LABEL[r.kind]}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => togglePinnedRecord(r)}
                  aria-pressed={pinned}
                  aria-label={pinned ? `Unpin ${r.title}` : `Pin ${r.title} to the menu`}
                  className={cn("hover:bg-accent text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-control pointer-coarse:size-touch", pinned && "text-brand")}
                >
                  {pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** A pinned record in the menu's Pinned group: same look as a pinned page. */
export function PinnedRecordLink({ record, onNavigate, tip }: { record: RecordRef; onNavigate?: () => void; tip?: boolean }) {
  const Icon = RECORD_ICON[record.kind];
  return (
    <Link
      to={record.to}
      onClick={onNavigate}
      title={tip ? record.title : undefined}
      className={cn(
        "text-muted-foreground hover:bg-accent hover:text-foreground relative flex h-8 items-center gap-stack rounded-control px-2.5 text-sm lg:h-7 pointer-coarse:h-11",
        tip && "md:max-lg:size-10 md:max-lg:justify-center md:max-lg:px-0",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className={cn("truncate", tip && "md:max-lg:sr-only")}>{record.title}</span>
      <Pin className={cn("text-muted-foreground ml-auto size-3", tip && "md:max-lg:hidden")} aria-label="Pinned" />
    </Link>
  );
}

/** A shift as a Recent entry: "Mon, Dec 22, 8:00 AM · Dr. Lee", opening that day with the shift. */
export function shiftRecord(s: { id: string; startsAt: string; providerName: string; siteName: string; siteTimezone: string }): Omit<RecordRef, "at"> {
  const day = dateIn(s.startsAt, s.siteTimezone);
  return { kind: "shift", id: s.id, title: `${formatDate(day)}, ${formatTime(s.startsAt, s.siteTimezone)} · ${s.providerName}`, to: `/?view=day&date=${day}&shift=${s.id}` };
}

/** The YYYY-MM-DD a moment falls on in a time zone. */
function dateIn(iso: string, timeZone: string): string {
  return dateFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}
