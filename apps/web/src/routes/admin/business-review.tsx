/**
 * Quarterly business review pack (PRO3, docs/adr/0030): one printable page per Client and quarter.
 * Shown outside the app shell so it prints clean; "Print or save as PDF" uses the browser's print.
 */
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { CONCERN_STATUS_LABELS, percentChange, quarterKey, quarterLabel, quarterOf, type ConcernStatus, type ReviewTotals } from "@scribe-ops/shared";
import { CompanyMark } from "@/features/company/company";
import { QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { todayLocal } from "@/features/directory/shared";
import { errText, pct, useReview } from "@/features/client-reports/api";

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const hoursText = (h: number | null) => (h === null ? "—" : h < 48 ? `${h}\u00a0h` : `${Math.round(h / 24)}\u00a0days`);

export function BusinessReviewPage() {
  const me = useMe();
  const { clientId } = useParams();
  const [params] = useSearchParams();
  const q = quarterKey.safeParse(params.get("quarter"));
  const quarter = q.success ? q.data : quarterOf(todayLocal());
  const review = useReview(clientId ?? null, quarter);
  const r = review.data;
  useDocumentTitle(r ? `${r.client.name} business review ${quarterLabel(quarter)}` : "Business review");

  return (
    <div className="bg-background min-h-svh">
      <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-stack px-4 pt-4 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link to="/reports?tab=review">
            <ArrowLeft /> Back to Reports
          </Link>
        </Button>
        <Button size="sm" onClick={() => window.print()} disabled={!r}>
          <Printer /> Print or save as PDF
        </Button>
      </div>
      <main className="mx-auto max-w-page space-y-6 px-4 py-6 print:max-w-none print:p-0 sm:px-8">
        {review.isError && <QueryError message={errText(review.error)} onRetry={() => review.refetch()} />}
        {review.isPending && <Skeleton className="h-96" />}
        {r && (
          <>
            <header className="flex items-start justify-between gap-group border-b pb-4">
              <div>
                <p className="text-sm">Quarterly business review · {quarterLabel(r.quarter)}</p>
                <h1 className="text-title-page font-semibold">{r.client.name}</h1>
                <p className="mt-1 text-sm">
                  {day(r.range.from)} to {day(r.range.to)}, {r.range.to.slice(0, 4)} · {r.sites.length} {r.sites.length === 1 ? "site" : "sites"}: {r.sites.map((s) => s.name).join(", ") || "none yet"}
                </p>
              </div>
              <CompanyMark company={me.company} className="text-2xl" />
            </header>

            <section aria-labelledby="qbr-headline" className="space-y-2">
              <h2 id="qbr-headline" className="sr-only">Headline numbers</h2>
              <div className="grid grid-cols-2 gap-stack sm:grid-cols-4 print:grid-cols-4">
                <Tile label="Coverage" value={pct(r.totals.coverage)} detail={`${r.totals.covered} of ${r.totals.shifts} shifts had a scribe`} change={points(r.totals.coverage, r.previous.coverage)} />
                <Tile label="Fill rate" value={pct(r.totals.fillRate)} detail={`${r.totals.filledOpenShifts} of ${r.totals.openShifts} open shifts filled`} change={points(r.totals.fillRate, r.previous.fillRate)} />
                <Tile label="Time to fill" value={hoursText(r.totals.medianTimeToFillHours)} detail="Median, open to filled" change={hoursChange(r.totals, r.previous)} />
                <Tile label="Provider pulse" value={r.pulse.average === null ? "—" : `${r.pulse.average} / 5`} detail={`${r.pulse.responses} of ${r.pulse.asked} providers answered`} />
              </div>
              <p className="text-muted-foreground text-xs">Changes compare with {quarterLabel(prevQ(r.quarter))}. {r.totals.hours.toLocaleString()} scribe hours delivered; {r.totals.callOuts} call-outs.</p>
            </section>

            <section aria-labelledby="qbr-months" className="space-y-2">
              <h2 id="qbr-months" className="font-semibold">Coverage by month</h2>
              <div className="grid grid-cols-3 gap-stack">
                {r.months.map((m) => (
                  <div key={m.month} className="rounded-card border p-3">
                    <div className="text-muted-foreground text-xs">{monthName(m.month)}</div>
                    <div className="text-xl font-semibold tabular-nums">{pct(m.coverage)}</div>
                    <div className="bg-muted mt-1.5 h-1.5 rounded-pill" aria-hidden>
                      <div className="bg-primary h-1.5 rounded-pill" style={{ width: `${Math.round((m.coverage ?? 0) * 100)}%` }} />
                    </div>
                    <div className="text-muted-foreground mt-1 text-xs tabular-nums">
                      {m.covered} of {m.shifts} shifts
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {r.commitments.length > 0 && (
              <section aria-labelledby="qbr-commit" className="space-y-2">
                <h2 id="qbr-commit" className="font-semibold">Coverage commitments</h2>
                <SimpleTable
                  head={["", "Target", "This quarter"]}
                  rows={r.commitments.map((c) => [c.label, `${c.targetPct}%`, c.actualPct === null ? "—" : `${c.actualPct}%${c.actualPct >= c.targetPct ? " · met" : " · below"}`])}
                />
              </section>
            )}

            {r.concerns.length > 0 && (
              <section aria-labelledby="qbr-concerns" className="space-y-2">
                <h2 id="qbr-concerns" className="font-semibold">Open concerns</h2>
                <SimpleTable
                  head={["Concern", "Raised", "Status"]}
                  rows={r.concerns.map((c) => [c.provider ? `${c.title} (${c.provider})` : c.title, day(c.raisedOn), CONCERN_STATUS_LABELS[c.status as ConcernStatus] ?? c.status])}
                />
              </section>
            )}

            <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
              <section aria-labelledby="qbr-sites" className="space-y-2">
                <h2 id="qbr-sites" className="font-semibold">By site</h2>
                <SimpleTable head={["Site", "Shifts", "Coverage"]} rows={r.bySite.map((s) => [s.name, String(s.shifts), pct(s.coverage)])} empty="No shifts this quarter." />
              </section>
              <section aria-labelledby="qbr-providers" className="space-y-2">
                <h2 id="qbr-providers" className="font-semibold">By provider</h2>
                <SimpleTable head={["Provider", "Shifts", "Coverage"]} rows={r.byProvider.map((s) => [s.name, String(s.shifts), pct(s.coverage)])} empty="No shifts this quarter." />
              </section>
            </div>

            <section aria-labelledby="qbr-scribes" className="space-y-2">
              <h2 id="qbr-scribes" className="font-semibold">Scribes</h2>
              <p className="text-sm">
                {r.scribes.worked} {r.scribes.worked === 1 ? "scribe" : "scribes"} worked at {r.client.name} this quarter
                {r.scribes.newScribes.length ? `, ${r.scribes.newScribes.length} of them new.` : "."}
              </p>
              {r.scribes.newScribes.length > 0 && (
                <SimpleTable head={["New scribe", "First shift", "Site"]} rows={r.scribes.newScribes.map((s) => [s.name, day(s.firstShift), s.site])} />
              )}
            </section>

            <footer className="text-muted-foreground border-t pt-3 text-xs">Prepared by Roster on {day(r.generatedOn)}, {r.generatedOn.slice(0, 4)}. Numbers come straight from the schedule; no patient information is included.</footer>
          </>
        )}
      </main>
    </div>
  );
}

const prevQ = (q: string) => {
  const y = Number(q.slice(0, 4));
  const n = Number(q.slice(6));
  return n === 1 ? `${y - 1}-Q4` : `${y}-Q${n - 1}`;
};

function points(now: number | null, before: number | null): { text: string; good: boolean } | null {
  if (now === null || before === null) return null;
  const d = Math.round((now - before) * 100);
  return { text: `${d >= 0 ? "+" : ""}${d} pts`, good: d >= 0 };
}

function hoursChange(now: ReviewTotals, before: ReviewTotals): { text: string; good: boolean } | null {
  const c = percentChange(now.medianTimeToFillHours, before.medianTimeToFillHours);
  return c === null ? null : { text: `${c > 0 ? "+" : ""}${c}%`, good: c <= 0 };
}

function Tile({ label, value, detail, change }: { label: string; value: string; detail: string; change?: { text: string; good: boolean } | null }) {
  return (
    <div className="rounded-card border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="text-muted-foreground text-xs">{detail}</div>
      {change && <div className={cn("mt-1 text-xs font-medium", change.good ? "text-success" : "text-destructive")}>{change.text} vs last quarter</div>}
    </div>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: string[][]; empty?: string }) {
  if (!rows.length) return <p className="text-sm">{empty ?? "No data for this quarter."}</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b">
          {head.map((h, i) => (
            <th key={i} scope="col" className={cn("text-muted-foreground py-1.5 text-xs font-medium", i === 0 ? "text-left" : "text-right")}>
              {h || <span className="sr-only">Name</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b last:border-0">
            {r.map((v, j) => (
              <td key={j} className={cn("py-1.5", j === 0 ? "text-left" : "text-right tabular-nums")}>
                {v}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
