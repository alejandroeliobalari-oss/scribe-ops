/**
 * Regular scribe board (SEN2, docs/adr/0048): every provider with their regular scribe and backup,
 * by Division. On a computer, drag a scribe from the list onto a provider's Regular or Backup
 * spot; anywhere, tap Change to pick from a list. A new regular goes through the provider's
 * regular schedules, so future shifts move over and the scribes get the usual change notice.
 */
import { useMemo, useState } from "react";
import { GripVertical, Users } from "lucide-react";
import { BOARD_FLAG_LABEL, type BoardProvider, type RegularScribeBoard } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, SearchField } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { leadershipError, useBoard, useLeadershipActions } from "./api";

type Slot = "regular" | "backup";
type Pick = { provider: BoardProvider; slot: Slot; scribeId?: string };
const DRAG_TYPE = "application/x-roster-scribe";

function PickDialog({ pick, board, onClose }: { pick: Pick; board: RegularScribeBoard; onClose: () => void }) {
  const { provider, slot } = pick;
  const current = slot === "regular" ? provider.regular : provider.backup;
  const [scribeId, setScribeId] = useState(pick.scribeId ?? current?.id ?? "");
  const { setRegular, setBackup } = useLeadershipActions();
  const toast = useToast();
  const act = slot === "regular" ? setRegular : setBackup;
  // Scribes in the provider's Division first, then everyone else.
  const own = board.scribes.filter((s) => provider.divisionId && s.divisionIds.includes(provider.divisionId));
  const others = board.scribes.filter((s) => !own.includes(s));
  const name = board.scribes.find((s) => s.id === scribeId)?.name;
  const save = () =>
    act.mutate(
      { providerId: provider.id, scribeId: scribeId || null },
      {
        onSuccess: (r) => {
          const moved = slot === "regular" ? (r as { updated?: number }).updated : undefined;
          toast(slot === "regular" ? `${name ?? "Nobody"} is now ${provider.name}'s regular scribe${moved ? `. ${moved} future shifts updated` : ""}.` : `${name ?? "Nobody"} is now ${provider.name}'s backup.`, "success");
          onClose();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md" aria-labelledby="board-pick-title">
      <DialogHeader>
        <DialogTitle id="board-pick-title">
          {slot === "regular" ? "Regular scribe" : "Backup scribe"} for {provider.name}
        </DialogTitle>
        <DialogDescription>
          {slot === "regular"
            ? `Changes all ${provider.patterns} of ${provider.name}'s regular schedules. Future shifts move to the new scribe and both scribes get the usual schedule change notice.`
            : "The backup is who you ask first when the regular is out. Nothing on the schedule changes."}
        </DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <DialogBody>
          <Field label="Scribe">
            <NativeSelect value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
              <NativeSelectOption value="">Nobody</NativeSelectOption>
              {own.length > 0 && (
                <optgroup label={provider.divisionName}>
                  {own.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                      {provider.trained.some((t) => t.id === s.id) ? " (knows them)" : ""}
                      {s.inTraining ? " (in training)" : ""}
                    </NativeSelectOption>
                  ))}
                </optgroup>
              )}
              <optgroup label={own.length ? "Other scribes" : "Scribes"}>
                {others.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                    {provider.trained.some((t) => t.id === s.id) ? " (knows them)" : ""}
                    {s.inTraining ? " (in training)" : ""}
                  </NativeSelectOption>
                ))}
              </optgroup>
            </NativeSelect>
          </Field>
          {act.error && <p className="text-destructive text-sm">{leadershipError(act.error)}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={act.isPending} disabled={(current?.id ?? "") === scribeId}>
            {slot === "regular" ? "Change regular scribe" : "Save backup"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

function SlotCell({ provider, slot, onPick, dragging }: { provider: BoardProvider; slot: Slot; onPick: (p: Pick) => void; dragging: boolean }) {
  const [over, setOver] = useState(false);
  const who = slot === "regular" ? provider.regular : provider.backup;
  const disabled = slot === "regular" && !provider.patterns;
  return (
    <div
      className={cn("flex min-w-0 items-center justify-between gap-inner rounded-md border border-transparent px-2 py-1", dragging && !disabled && "border-dashed border-border", over && "border-primary bg-primary/5")}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE);
        if (id && !disabled) onPick({ provider, slot, scribeId: id });
      }}
    >
      <span className="min-w-0">
        <span className="text-muted-foreground block text-xs">{slot === "regular" ? "Regular" : "Backup"}</span>
        <span className={cn("block truncate", !who && "text-muted-foreground")}>{who?.name ?? (disabled ? "No regular schedule" : "Nobody")}</span>
      </span>
      {!disabled && (
        <Button size="sm" variant="ghost" onClick={() => onPick({ provider, slot })} aria-label={`Change ${provider.name}'s ${slot === "regular" ? "regular" : "backup"} scribe`}>
          Change
        </Button>
      )}
    </div>
  );
}

export function BoardTab() {
  const q = useBoard();
  const [division, setDivision] = useState("");
  const [search, setSearch] = useState("");
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [dragging, setDragging] = useState(false);
  const b = q.data;
  const rows = useMemo(
    () => (b?.providers ?? []).filter((p) => (!division || p.divisionId === division) && (!onlyFlagged || p.flags.length) && (!search || p.name.toLowerCase().includes(search.toLowerCase()))),
    [b, division, onlyFlagged, search],
  );
  const scribes = useMemo(() => (b?.scribes ?? []).filter((s) => !division || s.divisionIds.includes(division)), [b, division]);
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;
  if (!b) return <Skeleton className="h-72" />;
  if (!b.providers.length)
    return (
      <EmptyState icon={Users} title="No providers yet" size="compact">
        Providers in your divisions show here with their regular scribe and backup.
      </EmptyState>
    );
  const flagged = b.providers.filter((p) => p.flags.length).length;
  return (
    <div className="space-y-stack">
      <p className="text-muted-foreground max-w-[75ch] text-sm">
        Each provider's regular scribe (from their regular schedules) and backup. On a computer, drag a scribe onto a provider. Anywhere, tap Change.
      </p>
      <div className="flex flex-wrap items-end gap-stack">
        {b.divisions.length > 1 && (
          <Field label="Division" className="w-48">
            <NativeSelect value={division} onChange={(e) => setDivision(e.target.value)}>
              <NativeSelectOption value="">All divisions</NativeSelectOption>
              {b.divisions.map((d) => (
                <NativeSelectOption key={d.id} value={d.id}>
                  {d.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        <SearchField label="Find a provider" placeholder="Find a provider" value={search} onValueChange={setSearch} className="w-56" />
        <Button variant={onlyFlagged ? "secondary" : "outline"} aria-pressed={onlyFlagged} onClick={() => setOnlyFlagged((x) => !x)}>
          Needs attention ({flagged})
        </Button>
      </div>
      <div className="grid items-start gap-group lg:grid-cols-[minmax(0,1fr)_14rem]">
        <ul className="bg-card divide-y rounded-card border" aria-label="Providers and their scribes">
          {rows.map((p) => (
            <li key={p.id} className="grid gap-inner px-4 py-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
              <div className="min-w-0">
                <div className="truncate font-medium">{p.name}</div>
                <div className="text-muted-foreground truncate text-xs">
                  {p.divisionName}
                  {p.trained.length > 0 && ` · Knows them: ${p.trained.map((t) => t.name).join(", ")}`}
                </div>
                {p.flags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {p.flags.map((f) => (
                      <Badge key={f} variant="attention">
                        {BOARD_FLAG_LABEL[f]}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <SlotCell provider={p} slot="regular" onPick={setPick} dragging={dragging} />
              <SlotCell provider={p} slot="backup" onPick={setPick} dragging={dragging} />
            </li>
          ))}
          {!rows.length && <li className="text-muted-foreground px-4 py-3 text-sm">No providers match.</li>}
        </ul>
        {/* Drag source: only useful with a mouse, so it's hidden on touch screens. */}
        <aside className="bg-card hidden rounded-card border p-3 pointer-fine:lg:block" aria-label="Scribes to drag">
          <h3 className="mb-1 text-sm font-medium">Scribes</h3>
          <p className="text-muted-foreground mb-2 text-xs">Drag one onto a Regular or Backup spot.</p>
          <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
            {scribes.map((s) => (
              <li
                key={s.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, s.id);
                  e.dataTransfer.effectAllowed = "copy";
                  setDragging(true);
                }}
                onDragEnd={() => setDragging(false)}
                className="hover:bg-accent flex cursor-grab items-center gap-1 rounded px-1 py-0.5 text-sm"
              >
                <GripVertical className="text-muted-foreground size-3.5" aria-hidden />
                <span className="truncate">{s.name}</span>
                {s.inTraining && <span className="text-muted-foreground text-xs">(training)</span>}
              </li>
            ))}
          </ul>
        </aside>
      </div>
      {pick && <PickDialog pick={pick} board={b} onClose={() => setPick(null)} />}
    </div>
  );
}
