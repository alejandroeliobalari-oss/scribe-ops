import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { EmailStatus } from "@scribe-ops/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { GoogleMark } from "@/components/ui/brand-marks";

export function useEmailStatus() {
  return useQuery({ queryKey: liveKey("email", "status"), queryFn: () => get<EmailStatus>("/api/email/status") });
}

/** Set once the person closes the banner; the account menu's "Connect Google" item takes over (round 2 FLO4). */
export const GOOGLE_BANNER_DISMISSED = "roster.google-banner-dismissed";

const wasDismissed = () => {
  try {
    return localStorage.getItem(GOOGLE_BANNER_DISMISSED) === "1";
  } catch {
    return false;
  }
};

/**
 * Shown on email screens when the Admin's Google account isn't connected (docs/adr/0005).
 * Once per person: after "Not now" it stays away, and the account menu keeps the reminder.
 */
export function GoogleStatusBanner({ calendar = false }: { calendar?: boolean }) {
  const status = useEmailStatus();
  const [dismissed, setDismissed] = useState(wasDismissed);
  if (!status.data || dismissed) return null;
  const { google } = status.data;
  if (google && google.missingScopes.length === 0) return null;
  return (
    // CMP15: a setup prompt, not a warning.
    <Alert
      variant="setup"
      action={
        <div className="flex flex-wrap gap-inner">
          <Button size="sm" variant="outline" asChild>
            <Link to="/settings?page=email">Connect in Settings</Link>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              try {
                localStorage.setItem(GOOGLE_BANNER_DISMISSED, "1");
              } catch {
                /* private mode: hide for this visit only */
              }
              setDismissed(true);
            }}
          >
            Not now
          </Button>
        </div>
      }
    >
      <GoogleMark />
      <AlertTitle>{google ? "Google needs to be reconnected" : "Google isn't connected yet"}</AlertTitle>
      <AlertDescription>
        {calendar
          ? "Booking links can't show your free times until your work Google account is connected."
          : "Until then, emails open as prefilled Gmail drafts for you to send, and automatic emails wait in Settings."}
      </AlertDescription>
    </Alert>
  );
}
