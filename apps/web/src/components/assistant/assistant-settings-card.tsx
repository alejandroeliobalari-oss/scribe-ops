/**
 * Owned by workstream: AI assistant. LDA Request cadence and inbox reader switches.
 * Rendered on the Review page and, once merged, in Settings.
 */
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
  const save = useMutation({
    mutationFn: (body: AssistantSettingsInput) => api("/api/assistant/settings", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["assistant-status"] }),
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
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-primary" checked={form.inboxEnabled} onChange={(e) => set("inboxEnabled", e.target.checked)} />
            Read email from known providers and scribes
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-primary"
              checked={form.ldaRequestsEnabled}
              onChange={(e) => set("ldaRequestsEnabled", e.target.checked)}
            />
            Send LDA Requests automatically
          </label>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="lda-every">Every (weeks)</Label>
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
              <Label htmlFor="lda-before">And days before LDA</Label>
              <Input
                id="lda-before"
                type="number"
                min={1}
                max={60}
                value={form.ldaRequestDaysBefore}
                onChange={(e) => set("ldaRequestDaysBefore", Number(e.target.value))}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={save.isPending}>Save</Button>
            {save.isSuccess && <span className="text-muted-foreground text-xs">Saved</span>}
            {save.isError && <span className="text-destructive text-xs">Couldn't save</span>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
