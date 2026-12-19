/**
 * STG6: settings that are about you, not the organization: how rows look on this device, your
 * notifications, who covers for you when you're away, and where you're signed in. Settings shows
 * it as its "You" page; the account menu (W3) links to /settings?page=you or opens this panel.
 */
import { DensityToggle } from "@/components/density-toggle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CoverCard } from "@/features/admin-tools/cover-when-away";
import { NotificationPrefsPanel } from "@/features/notifications/prefs";
import { SessionsCard } from "@/features/platform/security-settings";
import { useCan } from "@/lib/auth";
import { YourGmailCard } from "@/features/task-rules/gmail-card";

export function PersonalSettingsPanel() {
  const team = useCan("team");
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Display on this device</CardTitle>
          <CardDescription>Only changes this browser.</CardDescription>
        </CardHeader>
        <CardContent>
          <DensityToggle />
        </CardContent>
      </Card>
      <YourGmailCard />
      <Card id="notifications" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>My notifications</CardTitle>
          <CardDescription>How Roster reaches you, when it stays quiet, and a switch for every kind of notification.</CardDescription>
        </CardHeader>
        <CardContent>
          <NotificationPrefsPanel embedded />
        </CardContent>
      </Card>
      {team && <CoverCard />}
      <SessionsCard />
    </div>
  );
}
