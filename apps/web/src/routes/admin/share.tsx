/**
 * Share target for the installed app (manifest "share_target", docs/adr/0008): sharing a
 * WhatsApp message to Roster on an Android phone opens this page with the text filled in.
 */
import { useNavigate, useSearchParams } from "react-router";
import { PageHeader } from "@/components/placeholder-page";
import { WhatsAppImport } from "@/features/whatsapp/whatsapp-import";

export function SharePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // WhatsApp puts the message in "text"; some apps use "title" too.
  const text = [params.get("title"), params.get("text")].filter(Boolean).join("\n");
  return (
    <div className="space-y-4">
      <PageHeader title="Shared message" description="Check the text, then let Roster find the shift requests in it." />
      <WhatsAppImport initialText={text} onDone={(r) => r.created.length > 0 && navigate("/tasks")} />
    </div>
  );
}
