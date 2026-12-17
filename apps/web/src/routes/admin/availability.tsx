/** Availability: the days each Scribe can't work. They show as warnings when scheduling. */
import { PageHeader } from "@/components/placeholder-page";
import { UnavailabilityManager } from "@/features/availability/unavailability";
import { useLookups } from "@/features/calendar/lib";

export function AvailabilityPage() {
  const lookups = useLookups();
  const scribes = (lookups.data?.scribes ?? []).filter((s) => s.active);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Availability"
        description="Days scribes can't work. Scribes add their own in the portal. You'll see a warning if you schedule someone on one of these days."
      />
      <UnavailabilityManager base="/api/unavailability" scribes={scribes} />
    </div>
  );
}
