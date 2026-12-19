/**
 * On a Scribe's profile (docs/adr/0042): their training steps (ONB4, docs/adr/0057), where they are with the
 * portal invite (SEC2), when they last confirmed their details and their emergency contact (TRU1),
 * and the Chief Scribe account of a Scribe who became one (ONB5).
 */
import { useState } from "react";
import { Phone, ShieldCheck, UserCog } from "lucide-react";
import { INVITE_STAGE_LABELS, inviteStage } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/lib/auth";
import { formatDate } from "@/features/directory/shared";
import { onboardingError, useScribeOnboarding, useSendInvites } from "./api";
import { TrainingStepsCard } from "./training-steps-card";
import { NewChiefDialog } from "./new-chief-dialog";

export function OnboardingSection({ scribeId }: { scribeId: string }) {
  const q = useScribeOnboarding(scribeId);
  const send = useSendInvites();
  const toast = useToast();
  const canTeam = useCan("team");
  const [chief, setChief] = useState(false);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (!q.data) return null;
  const { firstWeek, invite, details, managerAccount } = q.data;
  return (
    <div className="grid items-start gap-group lg:grid-cols-2" data-testid="onboarding-section">
      <TrainingStepsCard scribeId={scribeId} firstWeek={firstWeek} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-stack">
            <ShieldCheck className="size-4" aria-hidden /> Portal and details
          </CardTitle>
          <CardDescription>{invite ? INVITE_STAGE_LABELS[inviteStage(invite)] : "Inactive"}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {invite && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-group gap-y-1">
              <dt className="text-muted-foreground">Invited</dt>
              <dd>{invite.invitedAt ? `${formatDate(invite.invitedAt.slice(0, 10))}${invite.inviteCount > 1 ? ` (${invite.inviteCount} times)` : ""}` : "Never"}</dd>
              <dt className="text-muted-foreground">On their phone</dt>
              <dd>{invite.installed ? "Yes" : "Not yet"}</dd>
              <dt className="text-muted-foreground">Notifications</dt>
              <dd>{invite.pushOn ? "On" : "Off"}</dd>
              <dt className="text-muted-foreground">Details confirmed</dt>
              <dd>
                {details.confirmedAt ? formatDate(details.confirmedAt.slice(0, 10)) : "Never"} {details.overdue && <Badge variant="attention">Overdue</Badge>}
              </dd>
              <dt className="text-muted-foreground">Emergency contact</dt>
              <dd>
                {details.emergencyContactName ? (
                  <span className="inline-flex flex-wrap items-center gap-inner">
                    {details.emergencyContactName}
                    {details.emergencyContactPhone && (
                      <a className="text-link inline-flex items-center gap-inner hover:underline" href={`tel:${details.emergencyContactPhone}`}>
                        <Phone className="size-3.5" aria-hidden /> {details.emergencyContactPhone}
                      </a>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not on file</span>
                )}
              </dd>
            </dl>
          )}
          <div className="flex flex-wrap gap-inner">
            {invite && !invite.signedIn && (
              <Button
                size="sm"
                variant="outline"
                loading={send.isPending}
                onClick={() =>
                  send.mutate(
                    { scribeIds: [scribeId] },
                    {
                      onSuccess: (r) => {
                        if (r.manual[0]) window.open(r.manual[0].composeUrl, "_blank", "noreferrer");
                        toast(r.sent ? "Invite sent." : r.manual.length ? "Gmail isn't connected: the invite is open in Gmail to send." : "Couldn't send the invite.");
                      },
                      onError: (e) => toast(onboardingError(e)),
                    },
                  )
                }
              >
                {invite.invitedAt ? "Resend invite" : "Send invite"}
              </Button>
            )}
            {managerAccount ? (
              <Badge variant="secondary">
                <UserCog className="size-3.5" aria-hidden /> Also a Chief Scribe: {managerAccount.name}
              </Badge>
            ) : (
              canTeam && (
                <Button size="sm" variant="ghost" onClick={() => setChief(true)}>
                  <UserCog /> Make Chief Scribe
                </Button>
              )
            )}
          </div>
        </CardContent>
      </Card>
      {canTeam && <NewChiefDialog open={chief} onOpenChange={setChief} scribeId={scribeId} />}
    </div>
  );
}
