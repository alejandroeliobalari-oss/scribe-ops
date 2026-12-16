/**
 * Last Day Available display. The LDA Request flow (automatic emails, AI updates) belongs to the
 * assistant workstream; this only shows the value and lets the Admin set it by hand.
 */
import { CalendarX2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { daysUntil, formatDate } from "./shared";

export function LdaBadge({ lastDayAvailable }: { lastDayAvailable: string | null }) {
  if (!lastDayAvailable) return null;
  const days = daysUntil(lastDayAvailable);
  if (days < 0) return <Badge variant="secondary">Left {formatDate(lastDayAvailable)}</Badge>;
  return (
    <Badge variant={days <= 30 ? "warning" : "outline"} title={`Last Day Available: ${formatDate(lastDayAvailable)}`}>
      <CalendarX2 />
      {days === 0 ? "Last day today" : `LDA in ${days} day${days === 1 ? "" : "s"}`}
    </Badge>
  );
}

export function LdaConfirmation({ lastDayAvailable, ldaConfirmedAt }: { lastDayAvailable: string | null; ldaConfirmedAt: string | null }) {
  if (!ldaConfirmedAt) {
    return <span className="text-muted-foreground text-xs">{lastDayAvailable ? "Not confirmed yet" : "No LDA on file"}</span>;
  }
  return <span className="text-muted-foreground text-xs">Confirmed {formatDate(ldaConfirmedAt)}</span>;
}
