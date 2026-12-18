/**
 * Owned by workstream: Open shifts, requests and WhatsApp. Drafts the Announcement and hands it to WhatsApp.
 * On phones (FIL5) it opens as a WhatsApp-style preview with one Open WhatsApp button; Edit shows the text box.
 */
import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle, Pencil, X } from "lucide-react";
import { formatAnnouncement, type OpenShiftView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useOpenShiftActions } from "./api";
import { shareAnnouncement } from "./share";
import { AnnouncementExtras } from "@/features/notifications/announcement-extras";

export function AnnouncementComposer({ shifts, onClose }: { shifts: OpenShiftView[]; onClose: () => void }) {
  const draft = formatAnnouncement(shifts, { appUrl: window.location.origin });
  const [text, setText] = useState(draft);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const { logAnnouncement } = useOpenShiftActions();

  // Re-draft when the selection changes; the Admin's edits apply to the current selection only.
  useEffect(() => setText(draft), [draft]);

  const ids = shifts.map((s) => s.id);
  const send = async () => {
    logAnnouncement.mutate(ids);
    await shareAnnouncement(text);
  };
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    logAnnouncement.mutate(ids);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card>
      <CardHeader className="flex items-start justify-between">
        <div className="space-y-1">
          <CardTitle>Announcement</CardTitle>
          <CardDescription>
            Edit if you like, then open WhatsApp and pick the scribe group. Nothing is sent until you tap send there.
          </CardDescription>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close announcement" onClick={onClose}>
          <X />
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!editing && (
          <div className="space-y-2 sm:hidden">
            <p className="text-muted-foreground text-xs">What the group will see</p>
            <div className="bg-success/10 rounded-card rounded-tl-none border px-3 py-2 text-sm leading-relaxed whitespace-pre-line">{text}</div>
          </div>
        )}
        <div className={cn("space-y-1", !editing && "hidden sm:block")}>
          <Textarea
            aria-label="Announcement text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-48 text-sm leading-relaxed"
          />
          <p className="text-muted-foreground text-xs tabular-nums">{text.length} characters</p>
        </div>
        <div className="flex flex-wrap gap-stack">
          <Button onClick={send} disabled={!text.trim()} className="max-sm:w-full">
            <MessageCircle /> Open WhatsApp
          </Button>
          {!editing && (
            <Button variant="outline" onClick={() => setEditing(true)} className="sm:hidden">
              <Pencil /> Edit text
            </Button>
          )}
          <Button variant="outline" onClick={copy} disabled={!text.trim()}>
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy text"}
            <span className="sr-only" aria-live="polite">{copied ? "Announcement copied" : ""}</span>
          </Button>
        </div>
        <AnnouncementExtras text={text} shiftIds={ids} />
      </CardContent>
    </Card>
  );
}
