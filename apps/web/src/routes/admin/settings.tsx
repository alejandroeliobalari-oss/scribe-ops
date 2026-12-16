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
      <PageHeader title="Settings" description="Your Google connection, which emails go out on their own, Booking Link hours, and the assistant." />
      <EmailSettingsSection />
      <section className="space-y-4">
        <h2 id="assistant" className="scroll-mt-6 text-base font-semibold">Assistant</h2>
        <AssistantSettingsCard />
      </section>
    </div>
  );
}
