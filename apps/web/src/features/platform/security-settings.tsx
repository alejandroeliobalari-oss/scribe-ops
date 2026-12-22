/**
 * Owned by workstream 1 (platform). Settings > Security (docs/adr/0016): your devices, idle
 * sign-out, data retention, backups, error alerts and the Activity Log export.
 */
import { useEffect, useState } from "react";
import { Download, LogOut } from "lucide-react";
import { DEFAULT_SECURITY_SETTINGS, RETENTION_KINDS, RETENTION_LABELS, type SecuritySettings } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { API_URL } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { SupportAccessCard } from "./support-access";
import {
  useBackupNow,
  useBackups,
  useOpsErrors,
  useSaveSecuritySettings,
  useSecuritySettings,
  useSessions,
  useSignOutOthers,
  useSignOutSession,
} from "./api";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Never";

const size = (bytes: number | null) => (bytes == null ? "" : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Your signed-in devices. Every user can manage their own; the portal can reuse this card. */
export function SessionsCard() {
  const sessions = useSessions();
  const signOut = useSignOutSession();
  const others = useSignOutOthers();
  const toast = useToast();
  const confirm = useConfirm();
  const list = sessions.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your devices</CardTitle>
        <CardDescription>Where you're signed in to Roster. Sign out a shared computer you forgot to sign out of.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y rounded-control border" aria-label="Signed-in devices">
          {list.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-stack px-3 py-row">
              <div>
                <p className="text-sm font-medium">
                  {s.device} {s.current && <Badge variant="secondary" className="ml-1">This device</Badge>}
                </p>
                <p className="text-muted-foreground text-xs">
                  {s.createdAt ? `Signed in ${when(s.createdAt)} · last used ${when(s.lastSeenAt)}` : "Signed in before Roster listed devices"}
                </p>
              </div>
              {!s.current && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => signOut.mutate(s.id, { onSuccess: () => toast(`Signed out ${s.device}.`) })}
                  aria-label={`Sign out ${s.device}`}
                >
                  <LogOut /> Sign out
                </Button>
              )}
            </li>
          ))}
          {sessions.isSuccess && list.length === 0 && <li className="text-muted-foreground px-3 py-row text-sm">No devices.</li>}
        </ul>
        {list.length > 1 && (
          <Button
            variant="outline"
            onClick={async () => {
              const ok = await confirm({ title: "Sign out every other device?", description: "You stay signed in here.", confirmLabel: "Sign out others", destructive: true });
              if (ok) others.mutate(undefined, { onSuccess: () => toast("Signed out every other device.") });
            }}
          >
            Sign out every other device
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function SettingsForm({ initial }: { initial: SecuritySettings }) {
  const save = useSaveSecuritySettings();
  const toast = useToast();
  const [idleOn, setIdleOn] = useState(initial.idleSignOutOn);
  const [idle, setIdle] = useState(String(initial.idleTimeoutMinutes));
  const [alertEmail, setAlertEmail] = useState(initial.alertEmail ?? "");
  const [keep, setKeep] = useState<Record<string, string>>(() =>
    Object.fromEntries(RETENTION_KINDS.map((k) => [k, initial.retention[k] == null ? "" : String(initial.retention[k])])),
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const retention = Object.fromEntries(RETENTION_KINDS.map((k) => [k, keep[k] ? Number(keep[k]) : null])) as SecuritySettings["retention"];
        save.mutate(
          { idleSignOutOn: idleOn, idleTimeoutMinutes: Number(idle) || DEFAULT_SECURITY_SETTINGS.idleTimeoutMinutes, retention, alertEmail: alertEmail.trim() || null },
          { onSuccess: () => toast("Security settings saved."), onError: () => toast("Couldn't save. Check the numbers are in range.", "error") },
        );
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>Idle sign-out</CardTitle>
          <CardDescription>
            For shared clinic computers: sign people out after this long without using Roster. Saved with the button below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex max-w-xs items-center justify-between gap-stack">
            <Label htmlFor="sec-idle-on">Sign people out when idle</Label>
            <Switch id="sec-idle-on" checked={idleOn} onCheckedChange={setIdleOn} />
          </div>
          <div className="max-w-xs space-y-1">
            <Label htmlFor="sec-idle">Minutes without activity</Label>
            <Input id="sec-idle" type="number" min={5} max={1440} required disabled={!idleOn} value={idle} onChange={(e) => setIdle(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Keep records for</CardTitle>
          <CardDescription>Roster deletes older records every night. Leave a box empty to keep them forever. Preference documents are never deleted automatically.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-stack sm:grid-cols-2">
          {RETENTION_KINDS.map((k) => {
            const meta = RETENTION_LABELS[k];
            const id = `sec-keep-${k}`;
            return (
              <div key={k} className="space-y-1">
                <Label htmlFor={id}>{meta.label} <span className="text-muted-foreground font-normal">(days)</span></Label>
                <Input
                  id={id}
                  type="number"
                  min={meta.min}
                  max={3650}
                  placeholder="Keep forever"
                  aria-describedby={`${id}-help`}
                  value={keep[k] ?? ""}
                  onChange={(e) => setKeep((s) => ({ ...s, [k]: e.target.value }))}
                />
                <p id={`${id}-help`} className="text-muted-foreground text-xs">{meta.help} At least {meta.min}&nbsp;days.</p>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Error alerts</CardTitle>
          <CardDescription>When something in Roster fails, senior managers get a notification, and an email goes to this address (at most once every 6 hours per problem).</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-w-sm space-y-1">
            <Label htmlFor="sec-alert">Send alerts to</Label>
            <Input id="sec-alert" type="email" placeholder="Every Senior Account Manager" value={alertEmail} onChange={(e) => setAlertEmail(e.target.value)} />
          </div>
          <RecentErrors />
        </CardContent>
      </Card>

      <Button type="submit" loading={save.isPending}>Save</Button>
    </form>
  );
}

function RecentErrors() {
  const errors = useOpsErrors();
  if (!errors.data) return null;
  if (!errors.data.length) return <p className="mt-3 text-sm">No errors recorded.</p>;
  return (
    <div className="mt-4 space-y-2">
      <h3 className="text-title-card font-semibold">Recent errors</h3>
      <ul className="divide-y rounded-control border text-sm">
        {errors.data.map((e) => (
          <li key={e.id} className="px-3 py-row">
            <p className="font-medium">{e.where}</p>
            <p className="text-muted-foreground break-words">{e.message}</p>
            <p className="text-muted-foreground text-xs">
              {e.count === 1 ? "Once" : `${e.count} times`}, last {when(e.lastAt)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BackupsCard() {
  const backups = useBackups();
  const now = useBackupNow();
  const save = useSaveSecuritySettings();
  const toast = useToast();
  const data = backups.data;
  const last = data?.runs.find((r) => r.status === "ok");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Backups</CardTitle>
        <CardDescription>
          {data && !data.enabled
            ? "Nightly copies are off for now, so Roster costs nothing to run. Cloudflare keeps 7 days of database history it can restore, and you can download a copy of your data any time. Turn on nightly copies below once R2 is set up."
            : data?.storage
            ? `Roster copies the whole database every night and keeps ${data.keepDays}\u00a0days of copies. ${last ? `Last copy: ${when(last.finishedAt)}, ${size(last.sizeBytes)}.` : "No copy yet."}`
            : "Nightly copies need Cloudflare R2, which isn't turned on yet. Cloudflare still keeps 7 days of history you can restore, and you can download a copy any time."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {data && (
          <div className="flex max-w-sm items-center justify-between gap-stack">
            <Label htmlFor="sec-backups-on">Nightly copies to Cloudflare R2</Label>
            <Switch
              id="sec-backups-on"
              checked={data.enabled}
              disabled={save.isPending}
              onCheckedChange={(nightlyBackupsOn) =>
                save.mutate({ nightlyBackupsOn }, { onSuccess: () => toast(nightlyBackupsOn ? "Nightly backups on." : "Nightly backups off.") })
              }
            />
          </div>
        )}
        <div className="flex flex-wrap gap-stack">
          <Button asChild variant="outline">
            <a href={`${API_URL}/api/security/backups/download`} download>
              <Download /> Download a copy of your data
            </a>
          </Button>
          {data?.storage && data.enabled && (
            <Button
              variant="outline"
              loading={now.isPending}
              onClick={() => now.mutate(undefined, { onSuccess: () => toast("Backup saved."), onError: () => toast("The backup failed. It's listed under Recent errors.", "error") })}
            >
              Back up now
            </Button>
          )}
        </div>
        {!!data?.runs.length && (
          <ul className="divide-y rounded-control border text-sm" aria-label="Recent backups">
            {data.runs.slice(0, 5).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-stack px-3 py-row">
                <span>
                  {when(r.startedAt)} <span className="text-muted-foreground">· {r.trigger === "nightly" ? "nightly" : "by hand"}</span>
                </span>
                <span className="text-muted-foreground">
                  {r.status === "ok" ? `${size(r.sizeBytes)}, ${r.rows ?? 0} rows` : r.status === "no_storage" ? "Skipped: no R2" : r.status === "failed" ? `Failed: ${r.error ?? ""}` : "Running"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">The download holds your team's data only, without sign-in sessions or Google keys. Restoring follows docs/runbooks/restore.md.</p>
      </CardContent>
    </Card>
  );
}

function ActivityExportCard() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Export the activity log</CardTitle>
        <CardDescription>A spreadsheet of who changed what, for HR or a client audit. Leave the dates empty for everything.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-stack">
        <div className="space-y-1">
          <Label htmlFor="sec-from">From</Label>
          <Input id="sec-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sec-to">To</Label>
          <Input id="sec-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-44" />
        </div>
        <Button asChild variant="outline">
          <a href={`${API_URL}/api/security/activity.csv${qs ? `?${qs}` : ""}`} download>
            <Download /> Download CSV
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

/** The whole Security section. Settings shows it to managers with the settings permission. */
export function SecuritySettingsSection() {
  const settings = useSecuritySettings();
  const team = useCan("team");
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(!!settings.data), [settings.data]);
  return (
    <div className="space-y-4">
      <SessionsCard />
      {ready && settings.data && <SettingsForm initial={settings.data} />}
      <SupportAccessCard />
      <BackupsCard />
      {team && <ActivityExportCard />}
    </div>
  );
}
