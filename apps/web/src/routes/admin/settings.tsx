/**
 * Owned by workstream: Email automation and intro meetings.
 * Settings page. Each module adds its own section component below.
 */
import { PageHeader } from "@/components/placeholder-page";
import { EmailSettingsSection } from "@/components/email/email-settings";

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />
      <EmailSettingsSection />
      {/* Assistant workstream: render <AssistantSettingsCard /> here (LDA Request cadence, inbox). */}
    </div>
  );
}
