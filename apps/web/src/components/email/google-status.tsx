import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { MailWarning } from "lucide-react";
import type { EmailStatus } from "@scribe-ops/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export function useEmailStatus() {
  return useQuery({ queryKey: liveKey("email", "status"), queryFn: () => get<EmailStatus>("/api/email/status") });
}

/** Shown on email screens when the Admin's Google account isn't connected (docs/adr/0005). */
export function GoogleStatusBanner({ calendar = false }: { calendar?: boolean }) {
  const status = useEmailStatus();
  if (!status.data) return null;
  const { google } = status.data;
  if (google && google.missingScopes.length === 0) return null;
  return (
    <Alert variant="warning">
      <MailWarning />
      <AlertTitle>{google ? "Google needs to be reconnected" : "Google isn't connected yet"}</AlertTitle>
      <AlertDescription>
        <span>
          {calendar
            ? "Booking Links can't show your free times until your work Google account is connected."
            : "Until then, emails open as prefilled Gmail drafts for you to send, and automatic emails wait in Settings."}{" "}
          <Link to="/settings" className="text-primary underline-offset-4 hover:underline">
            Connect in Settings
          </Link>
        </span>
      </AlertDescription>
    </Alert>
  );
}
