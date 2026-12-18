import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { MailWarning } from "lucide-react";
import type { EmailStatus } from "@scribe-ops/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
    // CMP15: a setup prompt, not a warning.
    <Alert
      variant="setup"
      action={
        <Button size="sm" variant="outline" asChild>
          <Link to="/settings?page=email">Connect in Settings</Link>
        </Button>
      }
    >
      <MailWarning />
      <AlertTitle>{google ? "Google needs to be reconnected" : "Google isn't connected yet"}</AlertTitle>
      <AlertDescription>
        {calendar
          ? "Booking Links can't show your free times until your work Google account is connected."
          : "Until then, emails open as prefilled Gmail drafts for you to send, and automatic emails wait in Settings."}
      </AlertDescription>
    </Alert>
  );
}
