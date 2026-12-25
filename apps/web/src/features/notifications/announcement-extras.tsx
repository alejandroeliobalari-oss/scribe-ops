/**
 * Extras under the WhatsApp Announcement (workstream 6). Sending stays one tap in WhatsApp (docs/adr/0002):
 * - Spanish version (AI10): an AI translation to copy or send as a second message.
 * - Remind me later (COM9): a notification at a chosen time (7 am by default) to come back and send it.
 * - useAnnounceFromLink: the reminder's link (/open-shifts?announce=id,id) reopens the Announcement.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { AlarmClock, Check, Copy, Languages } from "lucide-react";
import { nextSevenAm } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { shareAnnouncement } from "@/features/open-shifts/share";
import { WhatsAppMark } from "@/components/ui/brand-marks";

/** "2027-01-05T07:00" in local time, for a datetime-local input. */
function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function AnnouncementExtras({ text, shiftIds }: { text: string; shiftIds: string[] }) {
  const toast = useToast();
  const [spanish, setSpanish] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const [at, setAt] = useState(() => localInput(nextSevenAm(new Date())));
  const translate = useMutation({
    mutationFn: () => post<{ text: string }>("/api/whatsapp/translate", { text, to: "es" }),
    onSuccess: (r) => setSpanish(r.text),
    onError: () => toast("Couldn't translate right now. Try again in a minute.", "error"),
  });
  const remind = useMutation({
    mutationFn: () => post("/api/messages/reminders", { shiftIds, remindAt: new Date(at).toISOString() }),
    onSuccess: () => {
      setRemindOpen(false);
      toast(`We'll remind you ${new Date(at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}.`);
    },
    onError: () => toast("Choose a time in the next two weeks.", "error"),
  });
  // A new draft makes an old translation stale.
  useEffect(() => setSpanish(null), [text]);

  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap gap-stack">
        <Button variant="outline" size="sm" onClick={() => translate.mutate()} disabled={translate.isPending || !text.trim()}>
          <Languages /> {translate.isPending ? "Translating…" : spanish ? "Translate again" : "Spanish version"}
        </Button>
        <Button variant="outline" size="sm" aria-expanded={remindOpen} onClick={() => setRemindOpen((v) => !v)}>
          <AlarmClock /> Remind me later
        </Button>
      </div>
      {remindOpen && (
        <div className="flex flex-wrap items-end gap-stack">
          <label className="space-y-1 text-sm">
            <span className="block">Remind me at</span>
            <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="w-56" />
          </label>
          <Button size="sm" onClick={() => remind.mutate()} disabled={remind.isPending || !at}>
            Set reminder
          </Button>
        </div>
      )}
      {spanish !== null && (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">Spanish (AI translation; have a Spanish speaker check it before relying on it)</p>
          <Textarea aria-label="WhatsApp message in Spanish" value={spanish} onChange={(e) => setSpanish(e.target.value)} className="min-h-32 text-sm" lang="es" />
          <div className="flex flex-wrap gap-stack">
            <Button size="sm" onClick={() => shareAnnouncement(spanish)}>
              <WhatsAppMark className="fill-current" /> Open WhatsApp
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(spanish);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy Spanish"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Opens the Announcement for the shifts in ?announce=… (from a send-later reminder), once they've loaded. */
export function useAnnounceFromLink(shiftIds: string[], select: (ids: Set<string>) => void, open: () => void): void {
  const [params, setParams] = useSearchParams();
  const wanted = params.get("announce");
  useEffect(() => {
    if (!wanted || !shiftIds.length) return;
    const ids = wanted.split(",").filter((id) => shiftIds.includes(id));
    if (ids.length) {
      select(new Set(ids));
      open();
    }
    setParams({}, { replace: true });
  }, [wanted, shiftIds, select, open, setParams]);
}
