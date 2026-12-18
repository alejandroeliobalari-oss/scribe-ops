/**
 * REP6: a clean one-page Metrics summary for a manager. Opens in a new tab laid out for one
 * printed page; the browser's print dialog saves it as a PDF or sends it to a printer. Nothing
 * leaves the browser: no patient information, only counts and names of sites and divisions.
 */
import type { MetricsSummary, ReportsSummary } from "@scribe-ops/shared";
import { formatDateRange } from "@/lib/format";

const esc = (s: string | number) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

export function summaryHtml({ m, b, vs, range, reports }: { m: MetricsSummary; b?: MetricsSummary; vs: string; range: { from: string; to: string }; reports?: ReportsSummary }) {
  const delta = (now: number | null, before: number | null | undefined, unit: string) => {
    if (now === null || before === null || before === undefined) return "";
    const d = Math.round((now - before) * (unit === "points" ? 100 : 1));
    return d === 0 ? `same ${vs}` : `${d > 0 ? "up" : "down"} ${Math.abs(d)} ${unit} ${vs}`;
  };
  const tiles: [string, string, string][] = [
    ["Fill rate", pct(m.shifts.fillRate), delta(m.shifts.fillRate, b?.shifts.fillRate ?? null, "points")],
    ["Shifts covered", `${m.shifts.assigned} of ${m.shifts.total}`, ""],
    ["Unfilled shifts", String(m.shifts.open), delta(m.shifts.open, b?.shifts.open, "shifts")],
    ["Admin time saved", `${m.automation.estimatedHoursSaved} h`, "estimate"],
  ];
  const topSites = [...m.hoursBySite].sort((x, y) => y.hours - x.hours).slice(0, 5);
  const divisions = reports?.divisions ?? [];
  const title = `Roster metrics, ${formatDateRange(range.from, range.to)}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: letter; margin: 0.6in; }
  body { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1a1a1a; max-width: 7.3in; margin: 24px auto; }
  h1 { font-size: 22px; margin: 0 0 2px; } h2 { font-size: 15px; margin: 22px 0 6px; }
  .sub { color: #555; margin: 0 0 18px; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  .tile { border: 1px solid #ddd; border-radius: 8px; padding: 10px 12px; }
  .tile b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
  .tile span, .tile small { color: #555; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e5e5e5; } th { font-size: 12px; color: #555; font-weight: 600; }
  td.n, th.n { text-align: right; }
  .foot { margin-top: 24px; color: #777; font-size: 11px; }
  .actions { margin: 0 0 16px; } .actions button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #bbb; background: #fff; cursor: pointer; }
  @media print { .actions { display: none; } body { margin: 0; } }
</style></head><body>
<div class="actions"><button onclick="window.print()">Print or save as PDF</button></div>
<h1>${esc(title)}</h1>
<p class="sub">Coverage and automation for every Division you manage. Made in Roster on ${esc(new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }))}.</p>
<div class="tiles">${tiles.map(([l, v, d]) => `<div class="tile"><span>${esc(l)}</span><b>${esc(v)}</b><small>${esc(d)}</small></div>`).join("")}</div>
${
  divisions.length
    ? `<h2>Divisions</h2><table><thead><tr><th>Division</th><th class="n">Fill rate</th><th class="n">Shifts covered</th><th class="n">Call-outs</th><th class="n">Overtime</th></tr></thead><tbody>${divisions
        .map((d) => `<tr><td>${esc(d.name)}</td><td class="n">${pct(d.fillRate)}</td><td class="n">${d.assigned} of ${d.total}</td><td class="n">${d.callOuts}</td><td class="n">${d.overtimeHours} h</td></tr>`)
        .join("")}</tbody></table>`
    : ""
}
${
  topSites.length
    ? `<h2>Busiest sites</h2><table><thead><tr><th>Site</th><th class="n">Hours</th><th class="n">Shifts</th></tr></thead><tbody>${topSites
        .map((s) => `<tr><td>${esc(s.name)}</td><td class="n">${s.hours}</td><td class="n">${s.shifts}</td></tr>`)
        .join("")}</tbody></table>`
    : ""
}
<h2>Still open</h2>
<p>${m.unfilled.length ? `${m.unfilled.length} shift${m.unfilled.length === 1 ? "" : "s"} in this range ${m.unfilled.length === 1 ? "has" : "have"} no scribe yet.` : "Every shift in this range has a scribe."}</p>
<p class="foot">Fill rate counts shifts with a scribe out of all shifts that weren't cancelled. Admin time saved is an estimate from the minutes each automated task takes by hand.</p>
</body></html>`;
}

export function openSummary(args: Parameters<typeof summaryHtml>[0]) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(summaryHtml(args));
  w.document.close();
  return true;
}
