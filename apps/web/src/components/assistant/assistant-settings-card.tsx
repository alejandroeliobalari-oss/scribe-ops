/**
 * Owned by workstream: AI assistant. LDA Request cadence and inbox reader switches.
 * Rendered in Settings; the Review page links here.
 */
import { useToast } from "@/components/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AssistantSettingsInput } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { useAssistantStatus } from "./api";

export function AssistantSettingsCard({ className }: { className?: string }) {
  const status = useAssistantStatus();
  const qc = useQueryClient();
  const [form, setForm] = useState<AssistantSettingsInput | null>(null);
  useEffect(() => {
    if (status.data && !form) {
      const { ldaRequestEveryWeeks, ldaRequestDaysBefore, ldaRequestsEnabled, inboxEnabled } = status.data;
      setForm({ ldaRequestEveryWeeks, ldaRequestDaysBefore, ldaRequestsEnabled, inboxEnabled });
    }
  }, [status.data, form]);
  const toast = useToast();
  const save = useMutation({
    mutationFn: (body: AssistantSettingsInput) => api("/api/assistant/settings", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      toast("Assistant settings saved.");
      return qc.invalidateQueries({ queryKey: ["assistant-status"] });
    },
  });
  if (!form) return null;
  const set = <K extends keyof AssistantSettingsInput>(k: K, v: AssistantSettingsInput[K]) => setForm({ ...form, [k]: v });

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Assistant settings</CardTitle>
        <CardDescription>The assistant only proposes changes; you approve each one.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form);
          }}
        >
          <label className="flex items-start gap-stack">
            <Checkbox className="mt-0.5" checked={form.inboxEnabled} onChange={(e) => set("inboxEnabled", e.target.checked)} />
            <span>
              Read email from known providers and scribes
              <span className="text-muted-foreground block text-xs">Turns what they write into suggested changes for you to approve.</span>
            </span>
          </label>
          <label className="flex items-start gap-stack">
            <Checkbox className="mt-0.5" checked={form.ldaRequestsEnabled} onChange={(e) => set("ldaRequestsEnabled", e.target.checked)} />
            <span>
              Send last day available (LDA) requests automatically
              <span className="text-muted-foreground block text-xs">Asks each scribe to confirm their last day available on the schedule below.</span>
            </span>
          </label>
          <fieldset disabled={!form.ldaRequestsEnabled} className="grid gap-stack disabled:opacity-60 sm:grid-cols-2">
            <legend className="sr-only">LDA request schedule</legend>
            <div className="space-y-1">
              <Label htmlFor="lda-every">Ask every (weeks)</Label>
              <Input
                id="lda-every"
                type="number"
                min={1}
                max={26}
                value={form.ldaRequestEveryWeeks}
                onChange={(e) => set("ldaRequestEveryWeeks", Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="lda-before">And this many days before the LDA</Label>
              <Input
                id="lda-before"
                type="number"
                min={1}
                max={60}
                value={form.ldaRequestDaysBefore}
                onChange={(e) => set("ldaRequestDaysBefore", Number(e.target.value))}
              />
            </div>
          </fieldset>
          <div className="flex items-center gap-stack">
            <Button type="submit" loading={save.isPending}>Save</Button>
            {save.isError && <span role="alert" className="text-destructive text-xs">Couldn't save. Every is 1 to 26 weeks, days before is 1 to 60.</span>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
