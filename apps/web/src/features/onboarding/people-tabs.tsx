/**
 * People > Invites (SEC2) and People > Details (TRU1), docs/adr/0042.
 * Invites: send the portal invite to every scribe who hasn't been invited (filter by Division),
 * then follow each one from invited to signed in, on their phone and notifications on; resend to the rest.
 * Details: when each scribe last confirmed their phone, personal email and emergency contact, overdue first.
 */
import { useState } from "react";
import { Link } from "react-router";
import { Mail, Send } from "lucide-react";
import { INVITE_STAGE_LABELS, inviteStage, type InviteStatusRow } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { NativeSelect } from "@/components/ui/native-select";
import { StatusBadge, Tag } from "@/components/ui/status-badge";
import { Stat } from "@/components/ui/stat";
import { formatDate } from "@/features/directory/shared";
import { useDivisions } from "@/features/team/team-settings";
import { onboardingError, useDetailsStatus, useInvites, useSendInvites } from "./api";

function DivisionFilter({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const divisions = useDivisions();
  return (
    <div className="flex items-center gap-stack">
      <label htmlFor={id} className="text-sm font-medium">
        Division
      </label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-auto">
        <option value="">All I can see</option>
        {(divisions.data ?? []).map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

const yes = (on: boolean, label: string) => (on ? <StatusBadge status="done">{label}</StatusBadge> : <span className="text-muted-foreground text-sm">Not yet</span>);

export function InvitesTab() {
  const [division, setDivision] = useState("");
  const rows = useInvites(division);
  const send = useSendInvites();
  const toast = useToast();
  const [manual, setManual] = useState<{ scribeId: string; name: string; composeUrl: string }[]>([]);
  const data = rows.data ?? [];
  const notInvited = data.filter((r) => !r.invitedAt && !r.signedIn).length;
  const waiting = data.filter((r) => r.invitedAt && !r.signedIn).length;
  const counts = {
    signedIn: data.filter((r) => r.signedIn).length,
    installed: data.filter((r) => r.installed).length,
    push: data.filter((r) => r.pushOn).length,
  };
  const run = (input: Parameters<typeof send.mutate>[0], what: string) =>
    send.mutate(input, {
      onSuccess: (r) => {
        setManual(r.manual);
        const total = r.sent + r.manual.length;
        toast(
          total === 0
            ? "Nobody to invite."
            : r.manual.length
              ? `${total} ${what} ready. Gmail isn't connected, so open each one below and press Send.`
              : `${r.sent} ${what} sent.${r.remaining ? ` ${r.remaining} more to go: press again.` : ""}`,
        );
      },
      onError: (e) => toast(onboardingError(e)),
    });

  const columns: DataColumn<InviteStatusRow>[] = [
    { id: "name", header: "Scribe", cell: (r) => <Link to={`/scribes/${r.scribeId}`} className="text-link font-medium">{r.name}</Link>, sortValue: (r) => r.name },
    { id: "division", header: "Division", cell: (r) => r.divisionNames.join(", ") || "None", sortValue: (r) => r.divisionNames[0] ?? "", priority: 3 },
    {
      id: "stage",
      header: "Where they are",
      cell: (r) => {
        const s = inviteStage(r);
        return <StatusBadge status={s === "not_invited" ? "draft" : s === "invited" ? "requested" : "done"}>{INVITE_STAGE_LABELS[s]}</StatusBadge>;
      },
      sortValue: (r) => ["not_invited", "invited", "signed_in", "installed", "push_on"].indexOf(inviteStage(r)),
    },
    { id: "invited", header: "Invited", cell: (r) => (r.invitedAt ? `${formatDate(r.invitedAt.slice(0, 10))}${r.inviteCount > 1 ? ` (${r.inviteCount}×)` : ""}` : "Never"), sortValue: (r) => r.invitedAt ?? "", priority: 2 },
    { id: "signed", header: "Signed in", cell: (r) => yes(r.signedIn, "Yes"), sortValue: (r) => Number(r.signedIn), priority: 2 },
    { id: "installed", header: "On their phone", cell: (r) => yes(r.installed, "Yes"), sortValue: (r) => Number(r.installed), priority: 3 },
    { id: "push", header: "Notifications", cell: (r) => yes(r.pushOn, "On"), sortValue: (r) => Number(r.pushOn), priority: 3 },
    {
      id: "act",
      header: <span className="sr-only">Actions</span>,
      cardLabel: false,
      align: "end",
      cell: (r) =>
        r.signedIn ? null : (
          <Button size="sm" variant="ghost" loading={send.isPending && send.variables?.scribeIds?.[0] === r.scribeId} onClick={() => run({ scribeIds: [r.scribeId] }, "invite")}>
            <Send /> {r.invitedAt ? "Resend" : "Invite"}
          </Button>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <DivisionFilter id="inv-division" value={division} onChange={setDivision} />
        <div className="flex flex-wrap gap-inner">
          <Button disabled={!notInvited} loading={send.isPending && !send.variables?.scribeIds && !!send.variables?.onlyNotInvited} onClick={() => run({ divisionId: division || undefined, onlyNotInvited: true }, "invites")}>
            <Mail /> Invite {notInvited || ""} not yet invited
          </Button>
          <Button variant="outline" disabled={!waiting} loading={send.isPending && !send.variables?.scribeIds && !send.variables?.onlyNotInvited} onClick={() => run({ divisionId: division || undefined, onlyNotInvited: false }, "invites")}>
            Resend to {waiting || ""} not signed in
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-stack sm:grid-cols-4">
        <Stat label="Scribes" value={data.length} />
        <Stat label="Signed in" value={counts.signedIn} />
        <Stat label="On their phone" value={counts.installed} />
        <Stat label="Notifications on" value={counts.push} />
      </div>
      {manual.length > 0 && (
        <Alert>
          <AlertDescription className="space-y-2">
            <p>Gmail isn't connected, so these invites are ready to send from your own Gmail. Connect Gmail in Settings to send them all at once next time.</p>
            <ul className="flex flex-wrap gap-inner">
              {manual.map((m) => (
                <li key={m.scribeId}>
                  <Button size="sm" variant="outline" asChild>
                    <a href={m.composeUrl} target="_blank" rel="noreferrer">
                      <Mail /> {m.name}
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <DataTable
        label="Portal invites"
        rows={data}
        columns={columns}
        getRowId={(r) => r.scribeId}
        loading={rows.isPending}
        error={rows.isError ? { onRetry: () => void rows.refetch() } : null}
        defaultSort={{ id: "stage", dir: "asc" }}
        empty={<p className="text-sm">No active scribes here.</p>}
      />
    </div>
  );
}

export function DetailsTab() {
  const [division, setDivision] = useState("");
  const rows = useDetailsStatus(division);
  const data = rows.data ?? [];
  const overdue = data.filter((r) => r.overdue).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        <DivisionFilter id="det-division" value={division} onChange={setDivision} />
        <p className="text-muted-foreground text-sm">Scribes confirm their phone, personal email and emergency contact in the portal every 6 months.</p>
      </div>
      <Card>
        <CardContent className="flex flex-wrap gap-group py-3">
          <Stat label="Overdue" value={overdue} />
          <Stat label="Up to date" value={data.length - overdue} />
          <Stat label="No emergency contact" value={data.filter((r) => !r.hasEmergencyContact).length} />
        </CardContent>
      </Card>
      <DataTable
        label="Details check"
        rows={data}
        getRowId={(r) => r.scribeId}
        loading={rows.isPending}
        error={rows.isError ? { onRetry: () => void rows.refetch() } : null}
        empty={<p className="text-sm">Nobody uses the portal here yet.</p>}
        columns={[
          { id: "name", header: "Scribe", cell: (r) => <Link to={`/scribes/${r.scribeId}`} className="text-link font-medium">{r.name}</Link>, sortValue: (r) => r.name },
          { id: "division", header: "Division", cell: (r) => r.divisionNames.join(", ") || "None", priority: 3 },
          { id: "state", header: "Status", cell: (r) => (r.overdue ? <StatusBadge status="late">Overdue</StatusBadge> : <StatusBadge status="done">Up to date</StatusBadge>), sortValue: (r) => Number(!r.overdue) },
          { id: "confirmed", header: "Last confirmed", cell: (r) => (r.confirmedAt ? formatDate(r.confirmedAt.slice(0, 10)) : "Never"), sortValue: (r) => r.confirmedAt ?? "" },
          { id: "due", header: "Next due", cell: (r) => (r.dueOn ? formatDate(r.dueOn) : "Now"), sortValue: (r) => r.dueOn ?? "", priority: 2 },
          { id: "emergency", header: "Emergency contact", cell: (r) => (r.hasEmergencyContact ? <Tag>On file</Tag> : <span className="text-muted-foreground text-sm">Missing</span>), priority: 2 },
        ]}
      />
    </div>
  );
}
