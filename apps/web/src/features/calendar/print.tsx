/**
 * Printable site schedule (SCH14): a clean one-page week for one Site, to post at the clinic
 * or send to a clinic manager (print to PDF). Draft and cancelled Shifts are left out.
 */
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Printer, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { addDays, type CalendarLookups } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { formatDay, formatRange, shiftDate, useShifts } from "./lib";
import { useClosures } from "./api";
import { closuresOn } from "./views";

/**
 * CLV18: a preview first, with the Site, the week and what to include, then Print.
 */
export function PrintSchedule({ weekStart: initialWeek, siteId, lookups, onSite, onClose }: { weekStart: string; siteId: string; lookups: CalendarLookups; onSite: (id: string) => void; onClose: () => void }) {
  const [weekStart, setWeekStart] = useState(initialWeek);
  const [withOpen, setWithOpen] = useState(true);
  const [withClosed, setWithClosed] = useState(true);
  const weekEnd = addDays(weekStart, 6);
  const shifts = useShifts(weekStart, weekEnd, { siteId });
  const closures = useClosures(weekStart, weekEnd);
  const site = lookups.sites.find((s) => s.id === siteId);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const list = (shifts.data ?? []).filter((s) => s.status !== "cancelled" && !s.draft && (withOpen || s.scribeId));
  useEffect(() => {
    const prev = document.title;
    if (site) document.title = `${site.name} schedule, week of ${weekStart}`;
    return () => void (document.title = prev);
  }, [site, weekStart]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Print site week" className="roster-print bg-background fixed inset-0 z-command overflow-auto p-6 print:static print:p-0">
      <style>{`@media print { body * { visibility: hidden !important; } .roster-print, .roster-print * { visibility: visible !important; } .roster-print { position: absolute !important; inset: 0 !important; } @page { size: letter landscape; margin: 0.4in; } }`}</style>
      <div className="mb-4 flex flex-wrap items-center gap-stack print:hidden" role="group" aria-label="Print preview options">
        <h2 className="w-full text-title-card font-semibold">Print preview</h2>
        <NativeSelect aria-label="Site" value={siteId} onChange={(e) => onSite(e.target.value)} className="min-w-56">
          {lookups.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
        </NativeSelect>
        <div className="flex items-center gap-inner">
          <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>
            <ChevronLeft />
          </Button>
          <span className="min-w-36 text-center text-sm tabular-nums">Week of {formatDay(weekStart, { month: "short", day: "numeric" })}</span>
          <Button variant="outline" size="icon" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))}>
            <ChevronRight />
          </Button>
        </div>
        <label className="flex items-center gap-inner text-sm">
          <Checkbox checked={withOpen} onChange={(e) => setWithOpen(e.target.checked)} /> Shifts being filled
        </label>
        <label className="flex items-center gap-inner text-sm">
          <Checkbox checked={withClosed} onChange={(e) => setWithClosed(e.target.checked)} /> Closed days
        </label>
        <Button onClick={() => window.print()} disabled={shifts.isPending}>
          <Printer /> Print or save as PDF
        </Button>
        <Button variant="ghost" onClick={onClose} className="ml-auto">
          <X /> Close
        </Button>
      </div>
      <div className="mx-auto max-w-page text-black">
        <div className="mb-3 flex items-baseline justify-between border-b-2 border-black pb-1">
          <h1 className="text-xl font-semibold">{site?.name ?? "Site"}: scribe schedule</h1>
          <p className="text-sm">
            {formatDay(weekStart, { month: "long", day: "numeric" })} – {formatDay(weekEnd, { month: "long", day: "numeric", year: "numeric" })}
          </p>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-black text-left">
              <th className="w-32 py-1 pr-2">Day</th>
              <th className="w-36 py-1 pr-2">Time</th>
              <th className="py-1 pr-2">Provider</th>
              <th className="py-1">Scribe</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const day = list.filter((s) => shiftDate(s) === d);
              const closed = closuresOn(closures.data, d).filter((c) => !c.providerId && (!c.siteId || c.siteId === siteId));
              const label = formatDay(d, { weekday: "short", month: "short", day: "numeric" });
              if (!day.length)
                return (
                  <tr key={d} className="border-b border-black/30">
                    <td className="py-1 pr-2 font-medium">{label}</td>
                    <td colSpan={3} className="py-1 text-black/60">{closed.length && withClosed ? `Closed: ${closed.map((c) => c.name).join(", ")}` : "No scribes scheduled"}</td>
                  </tr>
                );
              return day.map((s, i) => (
                <tr key={s.id} className={i === day.length - 1 ? "border-b border-black/30" : undefined}>
                  <td className="py-1 pr-2 font-medium">{i === 0 ? label : ""}</td>
                  <td className="py-1 pr-2 tabular-nums">{formatRange(s)}</td>
                  <td className="py-1 pr-2">{s.providerName}</td>
                  <td className="py-1">{s.scribeName ?? <em>Being filled</em>}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-black/60">Printed from Roster. Times are local to the site. Changes after printing are in Roster.</p>
      </div>
    </div>
  );
}
