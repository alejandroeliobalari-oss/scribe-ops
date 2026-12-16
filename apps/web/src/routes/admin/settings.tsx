/**
 * Owned by workstream: Email automation and intro meetings.
 * Settings page. Each module adds its own section component below.
 */
import { PageHeader } from "@/components/placeholder-page";
import { EmailSettingsSection } from "@/components/email/email-settings";
import { AssistantSettingsCard } from "@/components/assistant/assistant-settings-card";

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />
      <EmailSettingsSection />
      <section className="space-y-4">
        <h2 className="text-base font-semibold">Assistant</h2>
        <AssistantSettingsCard />
      </section>
    </div>
  );
}
