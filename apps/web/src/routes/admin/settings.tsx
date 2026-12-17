/**
 * Owned by workstream: Email automation and intro meetings.
 * Settings page. Each module adds its own section component below; each shows only to
 * managers with the matching permission (docs/adr/0010).
 */
import { PageHeader } from "@/components/placeholder-page";
import { EmailSettingsSection } from "@/components/email/email-settings";
import { AssistantSettingsCard } from "@/components/assistant/assistant-settings-card";
import { TeamSettings } from "@/features/team/team-settings";
import { useCan } from "@/lib/auth";

export function SettingsPage() {
  const settings = useCan("settings");
  const team = useCan("team");
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Divisions and managers, your Google connection, which emails go out on their own, Booking Link hours, and the assistant." />
      {team && <TeamSettings />}
      {settings && <EmailSettingsSection />}
      {settings && (
        <section className="space-y-4">
          <h2 id="assistant" className="scroll-mt-6 text-base font-semibold">Assistant</h2>
          <AssistantSettingsCard />
        </section>
      )}
    </div>
  );
}
