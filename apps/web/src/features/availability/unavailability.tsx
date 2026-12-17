/**
 * Unavailability: days a Scribe can't work. One component for the admin page (with a
 * Scribe picker and every Scribe's days) and the portal (my own days).
 */
import { useState } from "react";
import { CalendarX, Plus, Trash2 } from "lucide-react";
import type { UnavailabilityView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { formatRange, todayIso, useUnavailability, useUnavailabilityActions } from "./api";

export function UnavailabilityManager({
  base,
  scribes,
}: {
  /** /api/unavailability (admin) or /api/portal/unavailability (a Scribe's own). */
  base: string;
  /** Admin only: who the days are for. */
  scribes?: { id: string; name: string }[];
}) {
  const q = useUnavailability(base);
  const { add, remove } = useUnavailabilityActions(base);
  const toast = useToast();
  const today = todayIso();
  const [scribeId, setScribeId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (scribes && !scribeId) return setError("Pick a scribe.");
    if (!start) return setError("Pick the first day.");
    const endDate = end || start;
    if (endDate < start) return setError("The last day is before the first day.");
    add.mutate(
      { startDate: start, endDate, note: note.trim() || undefined, ...(scribes ? { scribeId } : {}) },
      {
        onSuccess: () => {
          toast("Saved");
          setStart("");
          setEnd("");
          setNote("");
        },
        onError: (err) => setError(err instanceof ApiError && err.status === 400 ? "Check the dates." : "Could not save. Try again."),
      },
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent>
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            {scribes && (
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="un-scribe">Scribe</Label>
                <NativeSelect id="un-scribe" className="w-full" value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
                  <option value="">Choose a scribe…</option>
                  {scribes.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="un-start">First day</Label>
              <Input id="un-start" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="un-end">Last day <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input id="un-end" type="date" min={start || today} value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="un-note">Note <span className="text-muted-foreground font-normal">(optional, no health details)</span></Label>
              <Input id="un-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Vacation" />
            </div>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Button type="submit" disabled={add.isPending}>
                <Plus /> {scribes ? "Mark unavailable" : "Add days I can't work"}
              </Button>
              {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
            </div>
          </form>
        </CardContent>
      </Card>

      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState icon={CalendarX} title="No days marked">
          {scribes ? "Days scribes can't work show up here and as warnings when you schedule them." : "Add days you can't work so you aren't scheduled then."}
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-lg border">
          {q.data.map((u: UnavailabilityView) => (
            <li key={u.id} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-medium">{formatRange(u.startDate, u.endDate)}</div>
                <div className="text-muted-foreground truncate">
                  {[scribes ? u.scribeName : null, u.note].filter(Boolean).join(" · ")}
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${formatRange(u.startDate, u.endDate)}`}
                onClick={() => remove.mutate(u.id)}
                disabled={remove.isPending}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
