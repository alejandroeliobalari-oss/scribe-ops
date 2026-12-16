/**
 * Calendar: week/day views of every Shift, filters, single-Shift edits, and the Weekly Patterns tab.
 * Owned by workstream: Shift calendar and weekly patterns.
 */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Repeat } from "lucide-react";
import { addDays, startOfWeek, type ShiftView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDay, hours, todayLocal, useLookups, useShifts } from "@/features/calendar/lib";
import { PatternsPanel } from "@/features/calendar/patterns";
import { ShiftDialog, type ShiftDialogState } from "@/features/calendar/shift-dialog";
import { DayView, WeekView } from "@/features/calendar/views";

type View = "week" | "day";

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "patterns" ? "patterns" : "calendar";
  const view: View = params.get("view") === "day" ? "day" : "week";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayLocal();
  const filters = {
    siteId: params.get("site") ?? undefined,
    providerId: params.get("provider") ?? undefined,
    scribeId: params.get("scribe") ?? undefined,
  };
  const update = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  const from = view === "week" ? startOfWeek(date) : date;
  const to = view === "week" ? addDays(from, 6) : date;
  const lookups = useLookups();
  const shifts = useShifts(from, to, filters);
  const [dialog, setDialog] = useState<ShiftDialogState>(null);

  const list = shifts.data ?? [];
  const active = list.filter((s) => s.status !== "cancelled");
  const open = active.filter((s) => s.status === "open").length;
  const totalHours = active.reduce((h, s) => h + hours(s), 0);
  const step = view === "week" ? 7 : 1;
  const title =
    view === "week"
      ? `${formatDay(from, { month: "short", day: "numeric" })} – ${formatDay(to, { month: "short", day: "numeric", year: "numeric" })}`
      : formatDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description="Every shift across your sites. Click a shift to change its scribe, times or notes."
        actions={
          <ToggleGroup aria-label="Section">
            <ToggleGroupItem pressed={tab === "calendar"} onClick={() => update({ tab: undefined })}>
              <CalendarDays /> Shifts
            </ToggleGroupItem>
            <ToggleGroupItem pressed={tab === "patterns"} onClick={() => update({ tab: "patterns" })}>
              <Repeat /> Weekly patterns
            </ToggleGroupItem>
          </ToggleGroup>
        }
      />

      {!lookups.data ? (
        <Skeleton className="h-64" />
      ) : tab === "patterns" ? (
        <PatternsPanel lookups={lookups.data} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" aria-label="Previous" onClick={() => update({ date: addDays(date, -step) })}>
                <ChevronLeft />
              </Button>
              <Button variant="outline" size="sm" className="h-9" onClick={() => update({ date: undefined })}>Today</Button>
              <Button variant="outline" size="icon" aria-label="Next" onClick={() => update({ date: addDays(date, step) })}>
                <ChevronRight />
              </Button>
            </div>
            <h2 className="min-w-48 text-base font-semibold">{title}</h2>
            <ToggleGroup aria-label="View" className="ml-auto">
              <ToggleGroupItem pressed={view === "week"} onClick={() => update({ view: undefined })}>Week</ToggleGroupItem>
              <ToggleGroupItem pressed={view === "day"} onClick={() => update({ view: "day" })}>Day</ToggleGroupItem>
            </ToggleGroup>
            <Button size="sm" className="h-9" onClick={() => setDialog({ mode: "create", date })}>
              <Plus /> Add shift
            </Button>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <NativeSelect className="w-full" aria-label="Filter by site" value={filters.siteId ?? ""} onChange={(e) => update({ site: e.target.value || undefined })}>
              <NativeSelectOption value="">All sites</NativeSelectOption>
              {lookups.data.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
            <NativeSelect className="w-full" aria-label="Filter by provider" value={filters.providerId ?? ""} onChange={(e) => update({ provider: e.target.value || undefined })}>
              <NativeSelectOption value="">All providers</NativeSelectOption>
              {lookups.data.providers
                .filter((p) => !filters.siteId || p.siteIds.includes(filters.siteId))
                .map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
            </NativeSelect>
            <NativeSelect className="w-full" aria-label="Filter by scribe" value={filters.scribeId ?? ""} onChange={(e) => update({ scribe: e.target.value || undefined })}>
              <NativeSelectOption value="">All scribes</NativeSelectOption>
              <NativeSelectOption value="open">Open shifts only</NativeSelectOption>
              {lookups.data.scribes.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
          </div>

          <p className="text-muted-foreground text-sm" aria-live="polite">
            {shifts.isPending ? "Loading shifts…" : `${active.length} shifts · ${open} open · ${Math.round(totalHours)} scribe hours`}
          </p>

          {shifts.isError ? (
            <p className="text-destructive text-sm">Couldn't load shifts. Check your connection and try again.</p>
          ) : view === "week" ? (
            <WeekView
              weekStart={from}
              shifts={list}
              onOpen={(s: ShiftView) => setDialog({ mode: "edit", shift: s })}
              onAdd={(d) => setDialog({ mode: "create", date: d })}
              onPickDay={(d) => update({ view: "day", date: d })}
            />
          ) : (
            <DayView shifts={list} onOpen={(s) => setDialog({ mode: "edit", shift: s })} />
          )}

          <ShiftDialog state={dialog} lookups={lookups.data} onClose={() => setDialog(null)} />
        </>
      )}
    </div>
  );
}
