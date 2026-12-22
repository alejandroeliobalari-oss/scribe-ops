/** Every company on Roster: who's using it, who's stuck, who's gone quiet. Stat strip then one table, after Shopify's Customers (Refero). */
import { useState } from "react";
import { useNavigate } from "react-router";
import { Building2 } from "lucide-react";
import { ACTIVE_WORKER_DAYS, type CompanyStatus, type OwnerCompanyRow } from "@scribe-ops/shared";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { SearchField } from "@/components/ui/field";
import { Stat, StatStrip } from "@/components/ui/stat";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCompanies } from "./api";
import { CompanyBadge, CompanyName, Setup, ago, day, matches } from "./parts";

const FILTERS: { value: "all" | CompanyStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "closed", label: "Closed" },
];

const COLUMNS: DataColumn<OwnerCompanyRow>[] = [
  { id: "name", header: "Company", cell: (c) => <CompanyName c={c} />, sortValue: (c) => c.name },
  { id: "status", header: "Status", cell: (c) => <CompanyBadge status={c.status} />, sortValue: (c) => c.status },
  { id: "workers", header: "Active workers", align: "end", cell: (c) => c.activeWorkers.toLocaleString(), sortValue: (c) => c.activeWorkers },
  { id: "managers", header: "Managers", align: "end", priority: 3, cell: (c) => c.managers.toLocaleString(), sortValue: (c) => c.managers },
  { id: "setup", header: "Setup", priority: 3, cell: (c) => <Setup setup={c.setup} />, sortValue: (c) => (c.setup ? c.setup.done / Math.max(1, c.setup.total) : null) },
  { id: "seen", header: "Last active", priority: 2, cell: (c) => ago(c.lastActiveAt), sortValue: (c) => c.lastActiveAt },
  { id: "created", header: "Created", priority: 2, cell: (c) => day(c.createdAt), sortValue: (c) => c.createdAt },
];

export function CompaniesPage() {
  const list = useCompanies();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | CompanyStatus>("all");
  const all = list.data ?? [];
  const count = (s: CompanyStatus) => all.filter((c) => c.status === s).length;
  const rows = all.filter((c) => (filter === "all" || c.status === filter) && matches(q, c.name, c.slug));
  const settingUp = all.filter((c) => c.status === "active" && c.setup && !c.setup.finishedAt && c.setup.done < c.setup.total).length;
  return (
    <div className="space-y-6">
      <PageHeader title="Companies" description={`Active workers are people with a published shift in the last ${ACTIVE_WORKER_DAYS} days: the number a price would use. Nothing is charged today.`} />
      {list.data && (
        <StatStrip>
          <Stat label="Active companies" value={count("active").toLocaleString()} />
          <Stat label="Active workers" value={all.filter((c) => c.status === "active").reduce((n, c) => n + c.activeWorkers, 0).toLocaleString()} />
          <Stat label="Still setting up" value={settingUp.toLocaleString()} />
          <Stat label="Suspended" value={count("suspended").toLocaleString()} />
        </StatStrip>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-stack">
          <SearchField aria-label="Search companies" placeholder="Search companies" value={q} onValueChange={setQ} className="w-full sm:w-72" />
          <ToggleGroup variant="pills" aria-label="Status">
            {FILTERS.map((f) => (
              <ToggleGroupItem key={f.value} pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <DataTable
          label="Companies"
          rows={rows}
          columns={COLUMNS}
          getRowId={(c) => c.id}
          rowHref={(c) => `/owner/companies/${c.id}`}
          onRowClick={(c) => navigate(`/owner/companies/${c.id}`)}
          rowLabel={(c) => `Open ${c.name}`}
          loading={list.isPending}
          error={list.isError ? { message: "Couldn't load the companies.", onRetry: () => list.refetch() } : null}
          defaultSort={{ id: "created", dir: "desc" }}
          empty={<EmptyState icon={Building2} title={all.length ? "No companies match" : "No companies yet"}>{all.length ? "Try another name or status." : "They show here as soon as someone signs up."}</EmptyState>}
        />
      </div>
    </div>
  );
}
