/**
 * My notifications in the scribe portal (EVE8, docs/adr/0044): the same settings managers have
 * under Settings > You, on its own page, linked from Me.
 */
import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NotificationPrefsPanel } from "@/features/notifications/prefs";
import { useDocumentTitle } from "@/lib/use-document-title";

export function PortalNotificationsPage() {
  useDocumentTitle("My notifications");
  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" asChild>
        <Link to="/me">
          <ArrowLeft /> Me
        </Link>
      </Button>
      <PageHeader title="My notifications" description="How Roster reaches you, when it stays quiet, and a switch for every kind of notification." />
      <Card>
        <CardContent className="pt-6">
          <NotificationPrefsPanel embedded />
        </CardContent>
      </Card>
    </div>
  );
}
