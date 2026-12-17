/** Exports (MET1, OFF7, SAA11): every dataset as CSV or a Google Sheet, and the full data export. */
import { useState } from "react";
import { Archive } from "lucide-react";
import { addDays, type ExportDataset } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm";
import { ExportButton } from "@/features/export/export-button";
import { todayLocal } from "@/features/directory/shared";
import { downloadCustomerData, exportErrorMessage } from "@/lib/export";
import { useCan } from "@/lib/auth";

function Row({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">{children}</div>
    </div>
  );
}

function DateRange({ id, from, to, setFrom, setTo }: { id: string; from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-from`} className="text-xs">From</Label>
        <Input id={`${id}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-to`} className="text-xs">To</Label>
        <Input id={`${id}-to`} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" />
      </div>
    </>
  );
}

export function ExportsPanel() {
  const today = todayLocal();
  const [shiftFrom, setShiftFrom] = useState(today);
  const [shiftTo, setShiftTo] = useState(addDays(today, 27));
  const [hoursFrom, setHoursFrom] = useState(`${today.slice(0, 7)}-01`);
  const [hoursTo, setHoursTo] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const senior = useCan("edit_directory");
  const settings = useCan("settings");
  const confirm = useConfirm();
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  const directories: { dataset: ExportDataset; description: string }[] = [
    { dataset: "scribes", description: "Contact details, dates, status and trained sites." },
    { dataset: "providers", description: "Division, contact details, preferences and sites." },
    { dataset: "sites", description: "Names, addresses and time zones." },
  ];

  const downloadAll = async () => {
    const ok = await confirm({
      title: "Download all of your data?",
      description: "A zip with one spreadsheet per table: every shift, person, request and log entry your organization has in Roster. Sign-in secrets are left out. Keep it somewhere safe.",
      confirmLabel: "Download zip",
    });
    if (!ok) return;
    setZipBusy(true);
    setZipError(null);
    try {
      await downloadCustomerData();
    } catch (e) {
      setZipError(exportErrorMessage(e));
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Exports</CardTitle>
          <CardDescription>Download as CSV for Excel, or open as a new Google Sheet. List pages (Scribes, Providers, Sites, Metrics) have an Export button too.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          <Row title="Shifts" description="Every shift in the dates you pick, with site, provider, scribe and hours.">
            <DateRange id="ex-shifts" from={shiftFrom} to={shiftTo} setFrom={setShiftFrom} setTo={setShiftTo} />
            <ExportButton size="sm" dataset="shifts" params={{ from: shiftFrom, to: shiftTo }} />
          </Row>
          <Row title="Hours by scribe" description="Assigned shifts and hours per scribe, for payroll checks.">
            <DateRange id="ex-hours" from={hoursFrom} to={hoursTo} setFrom={setHoursFrom} setTo={setHoursTo} />
            <ExportButton size="sm" dataset="hours_by_scribe" params={{ from: hoursFrom, to: hoursTo }} />
          </Row>
          {senior && (
            <Row title="Approved time off" description="One month of approved time off, ready to record in Workday.">
              <div className="grid gap-1.5">
                <Label htmlFor="ex-month" className="text-xs">Month</Label>
                <Input id="ex-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 w-40" />
              </div>
              <ExportButton size="sm" dataset="time_off" params={{ month }} />
            </Row>
          )}
          {directories.map((d) => (
            <Row key={d.dataset} title={d.dataset[0]!.toUpperCase() + d.dataset.slice(1)} description={d.description}>
              <ExportButton size="sm" dataset={d.dataset} />
            </Row>
          ))}
        </CardContent>
      </Card>
      {settings && (
        <Card>
          <CardHeader>
            <CardTitle>Full data export</CardTitle>
            <CardDescription>Everything your organization has in Roster, one CSV per table in a zip. For audits, or for a customer who is leaving.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button variant="outline" onClick={downloadAll} disabled={zipBusy} aria-busy={zipBusy}>
              <Archive /> {zipBusy ? "Preparing…" : "Download all data"}
            </Button>
            {zipError && <p role="alert" className="text-destructive text-sm">{zipError}</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
