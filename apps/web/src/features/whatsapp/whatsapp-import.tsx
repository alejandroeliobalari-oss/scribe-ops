/**
 * Paste (or share) WhatsApp messages and turn the shift requests in them into Tasks
 * (POST /api/whatsapp/tasks, docs/adr/0008). The message text is read once and not stored.
 */
import { patientInfoMessage } from "@/lib/patient-info";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useLookups } from "@/features/calendar/lib";
import { ApiError, post } from "@/lib/api";

interface Result {
  created: { id: string; title: string }[];
  duplicates: number;
}

export function WhatsAppImport({ initialText = "", onDone }: { initialText?: string; onDone?: (r: Result) => void }) {
  const [text, setText] = useState(initialText);
  const [from, setFrom] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const lookups = useLookups();
  const toast = useToast();
  const run = useMutation({
    mutationFn: () => post<Result>("/api/whatsapp/tasks", { text, fromScribeId: from || null }),
    onSuccess: (r) => {
      setResult(r);
      if (r.created.length) {
        toast(r.created.length === 1 ? "1 task added." : `${r.created.length} tasks added.`);
        setText("");
        setFrom("");
      }
      onDone?.(r);
    },
  });
  const failed =
    patientInfoMessage(run.error) ??
    (run.error instanceof ApiError && (run.error.body as { error?: string } | null)?.error === "ai_unavailable"
      ? "The assistant couldn't read the messages just now. Try again in a minute, or add the task by hand."
      : run.isError
        ? "Couldn't read the messages. Try again."
        : null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <MessageCircle className="size-4" aria-hidden /> Shift requests from WhatsApp
        </CardTitle>
        <CardDescription>
          Paste or share messages from a WhatsApp chat. Each shift request in them becomes a task linked to the scribe and shift. Nothing on the schedule changes until you assign it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) run.mutate();
          }}
        >
          <NoPatientInfo value={text} />
          <div className="grid gap-inner">
            <Label htmlFor="wa-text">Messages</Label>
            <Textarea
              id="wa-text"
              rows={5}
              required
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setResult(null);
              }}
              placeholder={"[12/16/26, 9:02 AM] Sam Rivera: Can I pick up Friday at Central?"}
            />
          </div>
          <div className="grid gap-inner sm:max-w-xs">
            <Label htmlFor="wa-from">From (if the messages don't show a name)</Label>
            <NativeSelect id="wa-from" className="w-full" value={from} onChange={(e) => setFrom(e.target.value)}>
              <NativeSelectOption value="">Name in the messages</NativeSelectOption>
              {(lookups.data?.scribes ?? [])
                .filter((s) => s.active)
                .map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>
                ))}
            </NativeSelect>
          </div>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          )}
          {result && (
            <p role="status" className="text-muted-foreground text-sm">
              {result.created.length === 0 && result.duplicates === 0 && "No shift requests found in those messages."}
              {result.created.length === 0 && result.duplicates > 0 && "Those requests are already on your task list."}
              {result.created.length > 0 && `Added: ${result.created.map((t) => t.title).join("; ")}.`}
              {result.created.length > 0 && result.duplicates > 0 && ` ${result.duplicates} already on your list.`}
            </p>
          )}
          <div>
            <Button type="submit" disabled={!text.trim()} loading={run.isPending}>
              Find shift requests
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
