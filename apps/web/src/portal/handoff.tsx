/**
 * Provider handoff notes (POR1, docs/adr/0027): short tips Scribes write about a Provider for the
 * next Scribe, shown on the prep card. A Chief Scribe can hide one. No patient information.
 */
import { useState } from "react";
import { Lightbulb, Pencil, Trash2 } from "lucide-react";
import { HANDOFF_NOTE_MAX, type HandoffNoteView } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { hubError, useHubActions, useMyTipProviders, useProviderTips } from "./hub-api";

/** The editor for my own tip about one Provider. */
function TipEditor({ providerId, providerName, mine, onDone }: { providerId: string; providerName: string; mine: HandoffNoteView | null; onDone: () => void }) {
  const toast = useToast();
  const { saveTip, removeTip } = useHubActions();
  const [body, setBody] = useState(mine?.body ?? "");
  const fieldId = `tip-${providerId}`;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        saveTip.mutate({ providerId, body: body.trim() }, { onSuccess: () => (toast("Tip saved."), onDone()) });
      }}
    >
      <Label htmlFor={fieldId} className="text-xs">
        Your tip for the next scribe with {providerName}
      </Label>
      <NoPatientInfo value={body} />
      <Textarea
        id={fieldId}
        rows={3}
        maxLength={HANDOFF_NOTE_MAX}
        placeholder="e.g. Likes the HPI in short bullet points and reviews notes at lunch."
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <p className="text-muted-foreground text-xs">Other scribes see your first name. Your Chief Scribe can hide a tip.</p>
      {(saveTip.isError || removeTip.isError) && (
        <Alert variant="destructive">
          <AlertDescription>{hubError(saveTip.error ?? removeTip.error)}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-stack">
        <Button type="submit" size="sm" disabled={body.trim().length < 3} loading={saveTip.isPending}>
          Save tip
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {mine && (
          <Button type="button" size="sm" variant="ghost" loading={removeTip.isPending} onClick={() => removeTip.mutate(providerId, { onSuccess: () => (toast("Tip removed."), onDone()) })}>
            <Trash2 /> Remove
          </Button>
        )}
      </div>
    </form>
  );
}

function TipList({ notes }: { notes: HandoffNoteView[] }) {
  return (
    <ul className="space-y-1.5">
      {notes.map((n) => (
        <li key={n.id} className="bg-muted/50 rounded-control px-3 py-row text-sm">
          <p className="break-words whitespace-pre-line">{n.body}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {n.mine ? "You" : n.authorName}
            {n.hidden && (
              <Badge variant="secondary" className="ml-2 max-w-full whitespace-normal text-left">
                Hidden by your Chief Scribe
              </Badge>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** On the prep card: tips from other scribes, and a button to add mine. */
export function ProviderTips({ providerId, providerName }: { providerId: string | undefined; providerName: string }) {
  const q = useProviderTips(providerId);
  const [editing, setEditing] = useState(false);
  if (!providerId || q.isPending || !q.data) return null;
  const mine = q.data.find((n) => n.mine) ?? null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-inner text-xs font-medium">
        <Lightbulb className="size-3.5 text-warning" aria-hidden /> Tips from other scribes
      </div>
      {q.data.length === 0 && !editing && <p className="text-muted-foreground text-xs">No tips yet. After your shift, leave one for the next scribe.</p>}
      {q.data.length > 0 && <TipList notes={q.data} />}
      {editing ? (
        <TipEditor providerId={providerId} providerName={providerName} mine={mine} onDone={() => setEditing(false)} />
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
          <Pencil /> {mine ? "Edit my tip" : "Add a tip"}
        </Button>
      )}
    </div>
  );
}

/** Me > Provider tips: every Provider I worked with lately, with my tip. */
export function MyTipsSection() {
  const q = useMyTipProviders();
  const [open, setOpen] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-20" />;
  if (!q.data?.length) return <p className="text-sm">Once you've worked with a provider, you can leave a tip for the next scribe here.</p>;
  return (
    <ul className="divide-y text-sm">
      {q.data.map((p) => (
        <li key={p.providerId} className="space-y-1.5 py-row">
          <div className="flex items-center justify-between gap-stack">
            <div className="min-w-0">
              <div className="truncate font-medium">{p.providerName}</div>
              {p.note ? (
                <p className="text-muted-foreground line-clamp-2 text-xs break-words">
                  {p.note.body}
                  {p.note.hidden && " (hidden by your Chief Scribe)"}
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">No tip yet</p>
              )}
            </div>
            {open !== p.providerId && (
              <Button size="sm" variant="outline" onClick={() => setOpen(p.providerId)} aria-label={`${p.note ? "Edit tip" : "Add tip"} for ${p.providerName}`}>
                {p.note ? "Edit" : "Add tip"}
              </Button>
            )}
          </div>
          {open === p.providerId && <TipEditor providerId={p.providerId} providerName={p.providerName} mine={p.note} onDone={() => setOpen(null)} />}
        </li>
      ))}
    </ul>
  );
}
