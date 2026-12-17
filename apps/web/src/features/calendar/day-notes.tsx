/**
 * Day Notes (SCH9) and the Daily Ops Log (COM4), docs/adr/0025. Managers only.
 * A note per day for everyone or one Division ("Dr. Lee in surgery AM"), and a running log per
 * Division per day for chiefs (who called, what was covered, what's pending).
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { NotebookPen, StickyNote, Trash2 } from "lucide-react";
import { checkPatientInfo, DAY_NOTE_MAX, OPS_LOG_MAX, type DayNoteView, type DayNotesResult } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { api, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { errorMessage, formatDay } from "./lib";

export function useDayNotes(from: string, to: string) {
  return useQuery({
    queryKey: liveKey("day_note", from, to),
    queryFn: () => get<DayNotesResult>(`/api/planning/day-notes?from=${from}&to=${to}`),
    enabled: !!from && !!to,
    placeholderData: (p) => p,
  });
}

/** The live patient-info check for one field; the general warning is shown once at the top. */
function PatientInfoCheck({ value }: { value: string }) {
  const found = useMemo(() => checkPatientInfo(value).length > 0, [value]);
  return found ? <NoPatientInfo value={value} /> : null;
}

const forDay = (data: DayNotesResult | undefined, day: string) => (data?.notes ?? []).filter((n) => n.date === day);

/** Under each day's header: the day's notes in one line, or a small button to add one. */
export function DayNotesLine({ day, data, onOpen, className }: { day: string; data: DayNotesResult | undefined; onOpen: (day: string) => void; className?: string }) {
  const list = forDay(data, day);
  const notes = list.filter((n) => n.kind === "note");
  const logs = list.filter((n) => n.kind === "log").length;
  const dayName = formatDay(day, { weekday: "long", month: "long", day: "numeric" });
  if (!list.length) {
    return (
      <button
        type="button"
        onClick={() => onOpen(day)}
        title="Add a day note"
        className={cn("text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex items-center gap-1 rounded text-[11px] outline-none focus-visible:ring-[3px]", className)}
      >
        {/* Visible text first in the name (WCAG 2.5.3): "Note for Monday, January 5". */}
        <StickyNote className="size-3.5" aria-hidden /> <span>Note</span>
        <span className="sr-only"> for {dayName}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(day)}
      className={cn("bg-info/8 hover:bg-info/15 focus-visible:ring-ring/50 flex w-full min-w-0 items-start gap-1 rounded px-1.5 py-1 text-left text-[11px] outline-none focus-visible:ring-[3px]", className)}
    >
      <StickyNote className="text-info mt-px size-3.5 shrink-0" aria-hidden />
      <span className="sr-only">Note for {dayName}: </span>
      <span className="line-clamp-2 min-w-0 flex-1">{notes.length ? notes.map((n) => (n.divisionName ? `${n.divisionName}: ${n.body}` : n.body)).join(" · ") : "Ops log"}</span>
      {logs > 0 && (
        <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 tabular-nums">
          <NotebookPen className="size-3" aria-hidden />
          {logs}
          <span className="sr-only"> ops log {logs === 1 ? "entry" : "entries"}</span>
        </span>
      )}
    </button>
  );
}

/** The day's notes: for everyone, for a Division, and that Division's ops log. */
export function DayNotesDialog({ day, onClose }: { day: string | null; onClose: () => void }) {
  const q = useDayNotes(day ?? "", day ?? "");
  const data = day ? q.data : undefined;
  const [divisionId, setDivisionId] = useState("");
  useEffect(() => {
    if (!data || divisionId) return;
    setDivisionId(data.divisions.find((d) => d.canWrite)?.id ?? data.divisions[0]?.id ?? "");
  }, [data, divisionId]);
  const list = forDay(data, day ?? "");
  const division = data?.divisions.find((d) => d.id === divisionId);
  return (
    <Dialog open={!!day} onOpenChange={(o) => !o && onClose()} aria-labelledby="dn-title" className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle id="dn-title">Notes for {day ? formatDay(day, { weekday: "long", month: "long", day: "numeric" }) : ""}</DialogTitle>
        <DialogDescription>Only managers see these.</DialogDescription>
      </DialogHeader>
      {!data ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : (
        <div className="grid gap-5">
          <NoPatientInfo />
          <NoteEditor
            key={`all:${day}`}
            day={day!}
            divisionId=""
            title="Note for everyone"
            note={list.find((n) => n.kind === "note" && n.divisionId === "")}
            canWrite={data.canWriteEveryone}
            readOnlyHint="The Senior Chief Scribe or Account Manager writes this one."
          />
          {data.divisions.length > 0 && (
            <section aria-labelledby="dn-div" className="grid gap-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="dn-div" className="text-sm font-semibold">Division</h3>
                <NativeSelect aria-label="Division" className="w-48" value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
                  {data.divisions.map((d) => <NativeSelectOption key={d.id} value={d.id}>{d.name}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              {division && (
                <>
                  <NoteEditor
                    key={`${division.id}:${day}`}
                    day={day!}
                    divisionId={division.id}
                    title={`Note for ${division.name}`}
                    note={list.find((n) => n.kind === "note" && n.divisionId === division.id)}
                    canWrite={division.canWrite}
                    readOnlyHint={`Only ${division.name}'s managers write this.`}
                  />
                  <OpsLog day={day!} division={division} entries={list.filter((n) => n.kind === "log" && n.divisionId === division.id)} />
                </>
              )}
            </section>
          )}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Done</Button>
      </DialogFooter>
    </Dialog>
  );
}

function NoteEditor({ day, divisionId, title, note, canWrite, readOnlyHint }: { day: string; divisionId: string; title: string; note?: DayNoteView; canWrite: boolean; readOnlyHint: string }) {
  const [body, setBody] = useState(note?.body ?? "");
  useEffect(() => setBody(note?.body ?? ""), [note?.body]);
  const toast = useToast();
  const id = `dn-${divisionId || "all"}`;
  const save = useMutation({
    mutationFn: () => api("/api/planning/day-notes", { method: "PUT", body: JSON.stringify({ date: day, divisionId, body: body.trim() }) }),
    onSuccess: () => toast(body.trim() ? "Note saved" : "Note removed"),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  if (!canWrite) {
    return (
      <div className="grid gap-1">
        <p className="text-sm font-medium">{title}</p>
        {note ? <p className="text-sm whitespace-pre-wrap">{note.body}</p> : <p className="text-muted-foreground text-sm">No note.</p>}
        {note ? <p className="text-muted-foreground text-xs">{note.authorName}</p> : <p className="text-muted-foreground text-xs">{readOnlyHint}</p>}
      </div>
    );
  }
  const changed = body.trim() !== (note?.body ?? "");
  return (
    <form
      className="grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Label htmlFor={id}>{title}</Label>
      <PatientInfoCheck value={body} />
      <Textarea id={id} rows={2} maxLength={DAY_NOTE_MAX} value={body} placeholder="e.g. Dr. Lee in surgery in the morning; clinic starts at 1 PM" onChange={(e) => setBody(e.target.value)} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">{note ? `Last saved by ${note.authorName}` : ""}</span>
        <Button type="submit" size="sm" variant="outline" disabled={!changed} loading={save.isPending}>{body.trim() || !note ? "Save note" : "Remove note"}</Button>
      </div>
    </form>
  );
}

const timeOf = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function OpsLog({ day, division, entries }: { day: string; division: { id: string; name: string; canWrite: boolean }; entries: DayNoteView[] }) {
  const [body, setBody] = useState("");
  const toast = useToast();
  const add = useMutation({
    mutationFn: () => post("/api/planning/day-notes/log", { date: day, divisionId: division.id, body: body.trim() }),
    onSuccess: () => setBody(""),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/planning/day-notes/${id}`), onError: (e) => toast(errorMessage(e), "error") });
  const sorted = useMemo(() => [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [entries]);
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium" id={`ops-${division.id}`}>Ops log</p>
      {sorted.length ? (
        <ol className="grid gap-1.5" aria-labelledby={`ops-${division.id}`}>
          {sorted.map((e) => (
            <li key={e.id} className="bg-muted/40 flex items-start gap-2 rounded-md px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="whitespace-pre-wrap">{e.body}</span>
                <span className="text-muted-foreground block text-xs">
                  {e.authorName}, {timeOf(e.createdAt)}
                </span>
              </span>
              {e.canEdit && (
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Remove entry" onClick={() => remove.mutate(e.id)}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground text-sm">Nothing logged for {division.name} yet.</p>
      )}
      {division.canWrite && (
        <form
          className="grid gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) add.mutate();
          }}
        >
          <Label htmlFor={`ops-new-${division.id}`} className="sr-only">New ops log entry</Label>
          <PatientInfoCheck value={body} />
          <Textarea id={`ops-new-${division.id}`} rows={2} maxLength={OPS_LOG_MAX} value={body} placeholder="e.g. Sam called out 7:10; Jordan covering Dr. Lee" onChange={(e) => setBody(e.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!body.trim()} loading={add.isPending}>Add to log</Button>
          </div>
        </form>
      )}
    </div>
  );
}
