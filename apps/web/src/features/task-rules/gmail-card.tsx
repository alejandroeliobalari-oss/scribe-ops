/**
 * "Your Gmail" in Settings > You (docs/adr/0037). Managers are asked to connect it on their first
 * sign-in; here they connect it later, reconnect, or disconnect. Read-only: Roster keeps only
 * message ids, never email text.
 */
import { Mail, RefreshCw, Unplug } from "lucide-react";
import { Link } from "react-router";
import { useConfirm } from "@/components/confirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { API_URL } from "@/lib/api";
import { formatDateTime } from "@/features/directory/shared";
import { useRuleInbox, useTaskRuleMutations } from "./api";

const CONNECT = `${API_URL}/api/task-rules/google/connect`;

/** One line on the inbox, for the Task rules page. */
export function GmailStatusLine() {
  const inbox = useRuleInbox();
  if (inbox.isPending) return <Skeleton className="h-5 w-64" />;
  const i = inbox.data;
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
      <Mail className="size-4" aria-hidden />
      {i?.source ? (
        <>
          Email rules read <span className="text-foreground font-medium">{i.email}</span>
          {i.error ? <Badge variant="warning">{i.error}</Badge> : i.lastCheckedAt ? <span>· checked {formatDateTime(i.lastCheckedAt)}</span> : null}
        </>
      ) : (
        <>
          Email rules need your Gmail.{" "}
          <Link className="text-primary underline underline-offset-4" to="/settings?page=you">
            Connect it in Settings
          </Link>
        </>
      )}
    </p>
  );
}

export function YourGmailCard() {
  const inbox = useRuleInbox();
  const { disconnect } = useTaskRuleMutations();
  const confirm = useConfirm();
  const i = inbox.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your Gmail</CardTitle>
        <CardDescription>
          Your <Link className="text-primary underline underline-offset-4" to="/tasks/rules">task rules</Link> read new email here to add tasks, and Today shows your meetings
          from its calendar. Roster only reads them and never keeps the email or meetings themselves.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {inbox.isPending ? (
          <Skeleton className="h-9" />
        ) : i?.source === "own" ? (
          <div className="flex flex-wrap items-center justify-between gap-stack">
            <div className="text-sm">
              <div className="flex items-center gap-stack">
                <span className="font-medium">{i.email}</span>
                {i.error ? <Badge variant="warning">Needs attention</Badge> : <Badge variant="success">Connected</Badge>}
              </div>
              {i.error && <div className="text-muted-foreground text-xs">{i.error}</div>}
            </div>
            <div className="flex gap-stack">
              <Button variant="outline" asChild>
                <a href={CONNECT}>
                  <RefreshCw /> Reconnect
                </a>
              </Button>
              <Button
                variant="ghost"
                loading={disconnect.isPending}
                onClick={async () =>
                  (await confirm({ title: "Disconnect your Gmail?", description: "Your email rules stop adding tasks until you connect it again.", confirmLabel: "Disconnect Gmail", destructive: true })) &&
                  disconnect.mutate()
                }
              >
                <Unplug /> Disconnect
              </Button>
            </div>
          </div>
        ) : i?.source === "shared" ? (
          <div className="flex flex-wrap items-center justify-between gap-stack">
            <p className="text-sm">
              Using <span className="font-medium">{i.email}</span>, the Google account you connected in Settings &gt; Email and Google.
            </p>
            <Button variant="outline" asChild>
              <a href={CONNECT}>Use a different Gmail</a>
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-stack">
            <p className="text-sm">Not connected. Email rules can't run until you connect.</p>
            <Button asChild>
              <a href={CONNECT}>
                <Mail /> Connect Gmail
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
