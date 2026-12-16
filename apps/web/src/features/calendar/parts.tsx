/** Small calendar building blocks. Owned by workstream: Shift calendar and weekly patterns. */
import type { CalendarLookups, ShiftView } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";

export function StatusBadge({ status }: { status: ShiftView["status"] }) {
  if (status === "open") return <Badge variant="warning">Open</Badge>;
  if (status === "cancelled") return <Badge variant="secondary">Cancelled</Badge>;
  return <Badge variant="success">Assigned</Badge>;
}

/** Scribe <option>s: those trained for the site first, then the rest. Inactive scribes are left out. */
export function ScribeOptions({ scribes, siteId, currentId }: { scribes: CalendarLookups["scribes"]; siteId?: string; currentId?: string }) {
  const active = scribes.filter((s) => s.active || s.id === currentId);
  if (!siteId) return active.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>);
  const trained = active.filter((s) => s.siteIds.includes(siteId));
  const others = active.filter((s) => !s.siteIds.includes(siteId));
  return (
    <>
      <NativeSelectOptGroup label="Trained for this site">
        {trained.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
      </NativeSelectOptGroup>
      {others.length > 0 && (
        <NativeSelectOptGroup label="Not trained for this site">
          {others.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
        </NativeSelectOptGroup>
      )}
    </>
  );
}
