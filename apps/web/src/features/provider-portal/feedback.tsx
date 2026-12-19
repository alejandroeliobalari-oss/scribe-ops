/**
 * Feedback (docs/adr/0051): report a concern or complaint (it goes to the account manager's
 * Concerns list) or thank a scribe (they see it as a shout-out). Sent items show under Requests.
 */
import { useState } from "react";
import { Heart, MessageSquareWarning } from "lucide-react";
import type { ProviderFeedbackKind } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { todayLocal } from "@/features/directory/shared";
import { errText } from "@/features/client-reports/api";
import { PP, useMyScribes } from "./api";
import { useRefreshProviderMine } from "./requests";

export function FeedbackView() {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefreshProviderMine();
  const scribes = useMyScribes();
  const providers = me.providers ?? [];
  const [kind, setKind] = useState<ProviderFeedbackKind>("concern");
  const [providerId, setProviderId] = useState(providers.length === 1 ? providers[0]!.id : "");
  const [scribeId, setScribeId] = useState("");
  const [date, setDate] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const choices = (scribes.data ?? []).filter((s) => !providerId || s.providers.some((p) => p.id === providerId) || !s.providers.length);
  const ready = !!providerId && !!message.trim() && (kind === "concern" || !!scribeId);
  const submit = async () => {
    setSaving(true);
    try {
      await post(`${PP}/mine/feedback`, { providerId, kind, scribeId: scribeId || null, date: date || null, message: message.trim() });
      await refresh();
      toast(kind === "compliment" ? "Thank you. We passed it on." : "Sent. Your account manager will follow up.");
      setMessage("");
      setScribeId("");
      setDate("");
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Feedback</h1>
        <p className="text-muted-foreground text-sm">Tell us when something isn't right, or when a scribe did great work. You'll see what you sent under Requests.</p>
      </div>
      <Card>
        <CardContent className="pt-4">
          <form
            className="grid gap-stack sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="grid gap-1.5 sm:col-span-2">
              <span className="text-sm font-medium" id="feedback-kind">
                What kind of feedback?
              </span>
              <ToggleGroup aria-labelledby="feedback-kind">
                <ToggleGroupItem pressed={kind === "concern"} onClick={() => setKind("concern")}>
                  <MessageSquareWarning /> A concern or complaint
                </ToggleGroupItem>
                <ToggleGroupItem pressed={kind === "compliment"} onClick={() => setKind("compliment")}>
                  <Heart /> Thank a scribe
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            {providers.length > 1 && (
              <Field label="Provider">
                <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} className="w-full">
                  <NativeSelectOption value="">Pick a provider</NativeSelectOption>
                  {providers.map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <Field label="Scribe" optional={kind === "concern"}>
              <NativeSelect value={scribeId} onChange={(e) => setScribeId(e.target.value)} className="w-full">
                <NativeSelectOption value="">{kind === "concern" ? "Not about one scribe" : "Pick a scribe"}</NativeSelectOption>
                {choices.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {kind === "concern" && (
              <Field label="Clinic day" optional>
                <DateField value={date} onValueChange={setDate} max={todayLocal()} shortcuts={false} />
              </Field>
            )}
            <div className="space-y-2 sm:col-span-2">
              <NoPatientInfo value={message} />
              <Field label={kind === "concern" ? "What happened?" : "Your message to the scribe"} hint="Never patient information.">
                <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={2000} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" loading={saving} disabled={!ready}>
                {kind === "concern" ? "Send concern" : "Send thanks"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
