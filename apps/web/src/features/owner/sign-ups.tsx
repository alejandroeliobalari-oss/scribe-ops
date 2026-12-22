/**
 * Companies people started themselves. Sign-up is open to anyone with a Google account, so this is
 * where staff notice one that doesn't belong and suspend it, or one that got stuck and could use help.
 */
import { useState } from "react";
import { useNavigate } from "react-router";
import { Building2, Pause, Play, UserPlus } from "lucide-react";
import type { OwnerSignUp } from "@scribe-ops/shared";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { SearchField } from "@/components/ui/field";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useSignUps } from "./api";
import { CompanyBadge, CompanyName, Setup, ago, day, matches, useStatusActions } from "./parts";

export function SignUpsPage() {
  const list = useSignUps();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const { suspend, resume } = useStatusActions();
  const all = list.data ?? [];
  const rows = all.filter((c) => matches(q, c.name, c.slug, c.startedBy.name, c.startedBy.email));
  const columns: DataColumn<OwnerSignUp>[] = [
    { id: "name", header: "Company", cell: (c) => <CompanyName c={c} />, sortValue: (c) => c.name },
    {
      id: "who",
      header: "Started by",
      priority: 2,
      cell: (c) => (
        <span className="min-w-0">
          <span className="block">{c.startedBy.name}</span>
          <span className="text-muted-foreground block text-xs break-all">{c.startedBy.email}</span>
        </span>
      ),
      sortValue: (c) => c.startedBy.email,
    },
    { id: "at", header: "Signed up", cell: (c) => day(c.createdAt), sortValue: (c) => c.createdAt },
    { id: "setup", header: "Setup", priority: 3, cell: (c) => <Setup setup={c.setup} />, sortValue: (c) => (c.setup ? c.setup.done / Math.max(1, c.setup.total) : null) },
    { id: "seen", header: "Last active", priority: 3, cell: (c) => ago(c.lastActiveAt), sortValue: (c) => c.lastActiveAt },
    { id: "status", header: "Status", cell: (c) => <CompanyBadge status={c.status} />, sortValue: (c) => c.status },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "end",
      cardLabel: false,
      cell: (c) => (
        <Menu label={`Actions for ${c.name}`}>
          <MenuItem icon={Building2} onSelect={() => navigate(`/owner/companies/${c.id}`)}>
            Open
          </MenuItem>
          {c.status === "active" && (
            <MenuItem icon={Pause} destructive onSelect={() => void suspend(c)}>
              Suspend
            </MenuItem>
          )}
          {c.status === "suspended" && (
            <MenuItem icon={Play} onSelect={() => resume(c)}>
              Resume
            </MenuItem>
          )}
        </Menu>
      ),
    },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Sign-ups" description="Companies people started themselves, newest first. Anyone with a Google account can start one, so suspend any that don't belong." />
      <div className="space-y-3">
        <SearchField aria-label="Search sign-ups" placeholder="Search company, name or email" value={q} onValueChange={setQ} className="w-full sm:w-72" />
        <DataTable
          label="Sign-ups"
          rows={rows}
          columns={columns}
          getRowId={(c) => c.id}
          rowHref={(c) => `/owner/companies/${c.id}`}
          onRowClick={(c) => navigate(`/owner/companies/${c.id}`)}
          rowLabel={(c) => `Open ${c.name}`}
          loading={list.isPending}
          error={list.isError ? { message: "Couldn't load the sign-ups.", onRetry: () => list.refetch() } : null}
          defaultSort={{ id: "at", dir: "desc" }}
          empty={<EmptyState icon={UserPlus} title={all.length ? "No sign-ups match" : "No sign-ups yet"}>{all.length ? "Try another name or email." : "Companies show here as soon as someone starts one."}</EmptyState>}
        />
      </div>
    </div>
  );
}
