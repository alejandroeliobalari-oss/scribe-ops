/**
 * Draft a WhatsApp reply for a Task that came from WhatsApp (AI4). The draft is built from the
 * Task and its Shift (the original message isn't stored: docs/adr/0008); the Admin edits it,
 * then copies it or opens WhatsApp. Nothing is sent from Roster.
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy, MessageCircleReply } from "lucide-react";
import type { ReplyDraft } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { shareAnnouncement } from "@/features/open-shifts/share";
import { WhatsAppMark } from "@/components/ui/brand-marks";

export function ReplyDraftButton({ taskId }: { taskId: string }) {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const draft = useMutation({
    mutationFn: () => post<ReplyDraft>(`/api/whatsapp/tasks/${taskId}/reply`),
    onSuccess: (r) => setText(r.text),
    onError: () => toast("Couldn't draft a reply right now.", "error"),
  });
  if (text === null)
    return (
      <Button variant="ghost" size="sm" className="-ml-2 h-7" onClick={() => draft.mutate()} disabled={draft.isPending}>
        <MessageCircleReply /> {draft.isPending ? "Drafting…" : "Draft reply"}
      </Button>
    );
  return (
    <div className="mt-2 w-full space-y-2">
      <Textarea aria-label="WhatsApp reply" value={text} onChange={(e) => setText(e.target.value)} className="min-h-20 text-sm" />
      <div className="flex flex-wrap gap-stack">
        <Button size="sm" onClick={() => shareAnnouncement(text)}>
          <WhatsAppMark className="fill-current" /> Open WhatsApp
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setText(null)}>
          Close
        </Button>
      </div>
    </div>
  );
}
