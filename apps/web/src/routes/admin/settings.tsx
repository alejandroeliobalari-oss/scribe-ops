/**
 * Owned by workstream: Email automation and intro meetings.
 * Settings page. Each module adds its own section component below; each shows only to
 * managers with the matching permission (docs/adr/0011).
 */
import { PageHeader } from "@/components/placeholder-page";
import { DensityToggle } from "@/components/density-toggle";
import { EmailSettingsSection } from "@/components/email/email-settings";
import { AssistantSettingsCard } from "@/components/assistant/assistant-settings-card";
import { ScheduleSettingsCard } from "@/features/availability/schedule-settings-card";
import { CoverageSettingsCard } from "@/features/open-shifts/coverage-settings-card";
import { TimeOffRulesCard } from "@/features/availability/time-off-admin";
import { TimeCardRemindersCard, TimeOffPlanningCard } from "@/features/payroll/settings";
import { CalendarSettingsCard } from "@/features/calendar/publish";
import { TeamSettings } from "@/features/team/team-settings";
import { MessagingSettingsCard } from "@/features/notifications/messaging-settings-card";
import { useCan } from "@/lib/auth";
import { SecuritySettingsSection } from "@/features/platform/security-settings";
import { ReportSettingsCard } from "@/features/reports/report-settings-card";
import { CoverCard } from "@/features/admin-tools/cover-when-away";
import { DivisionSettingsCard } from "@/features/admin-tools/division-settings-card";
import { RulesCard } from "@/features/admin-tools/rules-card";
import { AttendanceSettingsSection } from "@/features/attendance/settings-card";
import { PeopleSettingsSection } from "@/features/talent/settings-card";
import { PortalSettingsCard } from "@/features/scribe-portal/settings-card";

export function SettingsPage() {
  const settings = useCan("settings");
  const team = useCan("team");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Divisions and managers, overtime limits, your Google connection, which emails go out on their own, Booking Link hours, and the assistant."
      />
      <section className="space-y-4" aria-labelledby="display">
        <h2 id="display" className="scroll-mt-6 text-title-section font-semibold">Display on this device</h2>
        <div className="bg-card rounded-card border p-4">
          <DensityToggle />
        </div>
      </section>
      {team && <TeamSettings />}
      {team && <CoverCard />}
      {settings && (
        <section className="space-y-4">
          <h2 id="schedule" className="scroll-mt-6 text-title-section font-semibold">Schedule</h2>
          <ScheduleSettingsCard />
          <DivisionSettingsCard />
          <CoverageSettingsCard />
          <TimeOffRulesCard />
          <TimeOffPlanningCard />
          <TimeCardRemindersCard />
          <CalendarSettingsCard />
        </section>
      )}
      {settings && <AttendanceSettingsSection />}
      {settings && <PeopleSettingsSection />}
      {settings && <EmailSettingsSection />}
      {settings && (
        <section className="space-y-4">
          <h2 id="automation" className="scroll-mt-6 text-title-section font-semibold">Automation</h2>
          <RulesCard />
        </section>
      )}
      {settings && (
        <section className="space-y-4">
          <h2 id="security" className="scroll-mt-6 text-title-section font-semibold">Security</h2>
          <SecuritySettingsSection />
        </section>
      )}
      {settings && (
        <section className="space-y-4">
          <h2 id="messaging" className="scroll-mt-6 text-title-section font-semibold">Notifications and messaging</h2>
          <MessagingSettingsCard />
        </section>
      )}
      {settings && (
        <section className="space-y-4">
          <h2 id="scribe-portal" className="scroll-mt-6 text-title-section font-semibold">Scribe portal</h2>
          <PortalSettingsCard />
        </section>
      )}
      {settings && (
        <section className="space-y-4">
          <h2 id="reports" className="scroll-mt-6 text-title-section font-semibold">Reports</h2>
          <ReportSettingsCard />
        </section>
      )}
      {settings && (
        <section className="space-y-4">
          <h2 id="assistant" className="scroll-mt-6 text-title-section font-semibold">Assistant</h2>
          <AssistantSettingsCard />
        </section>
      )}
    </div>
  );
}
