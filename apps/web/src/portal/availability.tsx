/** Scribe portal: the days I can't work. */
import { UnavailabilityManager } from "@/features/availability/unavailability";
import { useDocumentTitle } from "@/lib/use-document-title";

export function PortalAvailabilityPage() {
  useDocumentTitle("Availability");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Availability</h1>
        <p className="text-muted-foreground text-sm">Mark days you can't work so you don't get scheduled then. To give up a shift you already have, ask for time off on your schedule.</p>
      </div>
      <UnavailabilityManager base="/api/portal/unavailability" />
    </div>
  );
}
