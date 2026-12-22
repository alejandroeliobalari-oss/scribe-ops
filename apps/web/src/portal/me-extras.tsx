/**
 * Me, round two (docs/adr/0027): profile photo (POR11), the Sunday schedule email switch (POR2),
 * my work history download (POR10) and the pay period calendar (POR12, also on Time card).
 */
import { useRef, useState } from "react";
import { Link } from "react-router";
import { Camera, Download, FileText, Trash2 } from "lucide-react";
import { PHOTO_MAX_CHARS, PHOTO_SIZE_PX, WORK_HISTORY_COLUMNS, addDays } from "@scribe-ops/shared";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useMe } from "@/lib/auth";
import { downloadTable } from "@/lib/export";
import { fetchHistory, hubError, useHubActions, useHubMe, useLibrary, usePayCalendar } from "./hub-api";
import { orgToday } from "@/lib/org-zone";

/** Crops the middle square and scales it to PHOTO_SIZE_PX, as a JPEG data URL small enough for D1. */
export async function resizePhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PHOTO_SIZE_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, PHOTO_SIZE_PX, PHOTO_SIZE_PX);
  bitmap.close?.();
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if (url.length - url.indexOf(",") - 1 <= PHOTO_MAX_CHARS) return url;
  }
  throw new Error("too_big");
}

export function PhotoSection() {
  const me = useMe();
  const toast = useToast();
  const q = useHubMe();
  const { photo, removePhoto } = useHubActions();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-20" />;
  return (
    <div className="flex flex-wrap items-center gap-group">
      <ScribeAvatar name={me.name} photoUrl={q.data?.photoUrl} size="lg" />
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">Optional. Colleagues see it in Scribes, and your managers next to your name.</p>
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setProblem(null);
            try {
              const dataUrl = await resizePhoto(file);
              photo.mutate(dataUrl, { onSuccess: () => toast("Photo saved."), onError: (err) => setProblem(hubError(err)) });
            } catch {
              setProblem("Couldn't read that picture. Try a JPEG or PNG photo.");
            }
          }}
        />
        <div className="flex flex-wrap gap-stack">
          <Button size="sm" variant="outline" loading={photo.isPending} onClick={() => input.current?.click()}>
            <Camera /> {q.data?.photoUrl ? "Change photo" : "Add a photo"}
          </Button>
          {q.data?.photoUrl && (
            <Button size="sm" variant="ghost" loading={removePhoto.isPending} onClick={() => removePhoto.mutate(undefined, { onSuccess: () => toast("Photo removed.") })}>
              <Trash2 /> Remove
            </Button>
          )}
        </div>
        {problem && <p className="text-destructive text-xs">{problem}</p>}
      </div>
    </div>
  );
}

export function WeeklyEmailSection() {
  const q = useHubMe();
  const { weeklyEmail } = useHubActions();
  if (q.isPending) return <Skeleton className="h-10" />;
  if (!q.data?.weeklyEmailOn) return <p className="text-sm">Your managers have turned the Sunday email off for everyone.</p>;
  const on = !q.data.weeklyEmailOff;
  return (
    <div className="flex items-start justify-between gap-stack">
      <Label htmlFor="weekly-email" className="block font-normal">
        Sunday schedule email
        <span className="text-muted-foreground block text-xs">Every Sunday evening, your shifts for the week ahead, sent to your personal email.</span>
      </Label>
      <Switch id="weekly-email" checked={on} disabled={weeklyEmail.isPending} onCheckedChange={(v: boolean) => weeklyEmail.mutate(!v)} />
    </div>
  );
}

const today = () => orgToday();

export function WorkHistorySection() {
  const [from, setFrom] = useState(() => addDays(today(), -90));
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const valid = !!from && !!to && from <= to && to <= addDays(from, 365);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const h = await fetchHistory(from, to);
          downloadTable({
            title: `My work history ${from} to ${to}`,
            columns: [...WORK_HISTORY_COLUMNS],
            rows: h.rows.map((r) => [r.date, r.providerName, r.siteName, r.start, r.end, r.scheduledHours, r.clockedHours, r.remote ? "Yes" : "No"]),
          });
          setSummary(`${h.rows.length} shift${h.rows.length === 1 ? "" : "s"}, ${h.totalScheduled} hours scheduled${h.totalClocked ? `, ${h.totalClocked} clocked` : ""}.`);
        } catch (err) {
          setError(hubError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-stack">
        <div className="space-y-1">
          <Label htmlFor="history-from" className="text-xs">
            From
          </Label>
          <Input id="history-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="history-to" className="text-xs">
            To
          </Label>
          <Input id="history-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {!valid && <p className="text-muted-foreground text-xs">Pick up to a year at a time.</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {summary && (
        <p role="status" className="text-muted-foreground text-xs">
          Downloaded: {summary}
        </p>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={!valid} loading={busy}>
        <Download /> Download (CSV)
      </Button>
    </form>
  );
}

/** PRT16: the Documents entry only shows once there is a document in it. */
export function DocumentsLink() {
  const q = useLibrary();
  if (!q.data?.length) return null;
  return (
    <Button size="sm" variant="outline" asChild>
      <Link to="/library">
        <FileText /> Documents
      </Link>
    </Button>
  );
}

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * POR12: pay dates and correction cutoffs for the next few pay periods. One card per period with the
 * current one first, so nothing is cut off on a phone (PRT9).
 */
export function PayCalendarSection() {
  const q = usePayCalendar();
  if (q.isPending) return <Skeleton className="h-32" />;
  if (!q.data) return null;
  const periods = [...q.data.periods.filter((p) => p.current), ...q.data.periods.filter((p) => !p.current)];
  return (
    <section className="space-y-2" aria-labelledby="pay-calendar-title">
      <div>
        <h2 id="pay-calendar-title" className="text-title-card font-semibold">
          Pay calendar
        </h2>
        <p className="text-muted-foreground text-xs">Send time card corrections by 11:59 PM on the cutoff day so they make that paycheck.</p>
      </div>
      <ul className="grid gap-inner sm:grid-cols-2">
        {periods.map((p) => (
          <li key={p.start} className={p.current ? "selected rounded-card border border-brand/40 px-4 py-3" : "rounded-card border px-4 py-3"}>
            <div className="flex flex-wrap items-center justify-between gap-stack">
              <span className="text-sm font-medium tabular-nums">
                {fmt(p.start)} – {fmt(p.end)}
              </span>
              {p.current && <Badge variant="info">Now</Badge>}
            </div>
            <dl className="mt-1.5 grid grid-cols-2 gap-stack text-sm">
              <div>
                <dt className="text-muted-foreground text-xs">Corrections due</dt>
                <dd className="tabular-nums">{fmt(p.end)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Payday</dt>
                <dd className="font-semibold tabular-nums">{fmt(p.payDate)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
