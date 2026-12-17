/**
 * Shift Comments (COM7): a short thread on a Shift between its managers and its Scribe,
 * shown in the admin shift dialog and on each Shift in the scribe portal. Collapsed until
 * opened, so it costs nothing on long schedules. No patient information (docs/adr/0004).
 */
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Send, Trash2 } from "lucide-react";
import { NO_PATIENT_INFO_WARNING, SHIFT_COMMENT_MAX, type ShiftComment } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { timeAgo } from "@/components/assistant/api";
import { ApiError, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/auth";
import { useMentionPicker } from "@/features/manager-ai/mention-picker";

export function ShiftComments({ shiftId, defaultOpen = false, className }: { shiftId: string; defaultOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      {!open ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} className="text-muted-foreground -ml-2">
          <MessageSquare /> Comments
        </Button>
      ) : (
        <Thread shiftId={shiftId} />
      )}
    </div>
  );
}

function Thread({ shiftId }: { shiftId: string }) {
  const qc = useQueryClient();
  const key = liveKey("shift_comment", shiftId);
  const q = useQuery({ queryKey: key, queryFn: () => get<ShiftComment[]>(`/api/shift-comments/${shiftId}`) });
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // Mention a manager (COM5): managers and scribes can @mention a manager here.
  const mention = useMentionPicker(text, setText, field);
  const isScribe = useMe().role === "scribe";
  const add = useMutation({
    mutationFn: () => post(`/api/shift-comments/${shiftId}`, { body: text.trim() }),
    onSuccess: () => {
      setText("");
      qc.invalidateQueries({ queryKey: key });
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/shift-comments/comment/${id}`), onSettled: () => qc.invalidateQueries({ queryKey: key }) });
  const patientInfo = add.error instanceof ApiError && (add.error.body as { error?: string } | null)?.error === "patient_info";
  return (
    <section aria-label="Shift comments" className="space-y-2 rounded-md border p-2.5">
      <h4 className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        <MessageSquare className="size-3.5" /> Comments
      </h4>
      {q.data?.length ? (
        <ul className="space-y-1.5">
          {q.data.map((c) => (
            <li key={c.id} className={cn("group flex gap-2 text-sm", c.mine && "flex-row-reverse text-right")}>
              <div className={cn("max-w-[85%] rounded-lg px-2.5 py-1.5", c.mine ? "bg-primary/10" : "bg-muted")}>
                <p className="whitespace-pre-wrap break-words">{c.body}</p>
                <p className="text-muted-foreground text-[0.6875rem]">
                  {c.mine ? "You" : c.authorName}
                  {c.authorRole === "manager" && !c.mine ? " (manager)" : ""} · {timeAgo(c.createdAt)}
                </p>
              </div>
              {c.mine && (
                <Button type="button" variant="ghost" size="icon-sm" className="opacity-60 group-hover:opacity-100" aria-label="Delete comment" onClick={() => remove.mutate(c.id)}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">{q.isPending ? "Loading…" : "No comments yet. Managers and the scribe on this shift see them."}</p>
      )}
      {/* Not a <form>: the admin shift dialog is already one, and forms can't nest. */}
      <div className="relative flex gap-2">
        <Input
          ref={field}
          {...mention.fieldProps}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (mention.onKeyDown(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (text.trim()) add.mutate();
            }
          }}
          maxLength={SHIFT_COMMENT_MAX}
          placeholder={isScribe ? "Write a comment" : "Write a comment, @ to mention a manager"}
          aria-label="Write a comment"
          className="h-8"
        />
        {mention.popup && <div className="absolute top-8 left-0">{mention.popup}</div>}
        <Button type="button" size="sm" onClick={() => text.trim() && add.mutate()} disabled={!text.trim() || add.isPending} aria-label="Send comment">
          <Send />
        </Button>
      </div>
      <p className={cn("text-[0.6875rem]", patientInfo ? "text-destructive" : "text-muted-foreground")}>
        {patientInfo ? "That looks like patient information. Take it out and try again." : NO_PATIENT_INFO_WARNING}
      </p>
    </section>
  );
}
