/** Automation rules (AI8, workstream 8, flag "automation_rules"): "when this happens, do that", in Settings. */
import { useState } from "react";
import { Trash2, Zap } from "lucide-react";
import { RULE_ACTIONS, RULE_ACTION_LABELS, RULE_TRIGGERS, RULE_TRIGGER_LABELS, type RuleAction, type RuleTrigger } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { useFlag } from "@/lib/flags";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { useRuleManagers, useRuleMutations, useRules } from "./api";

function AddRule() {
  const [trigger, setTrigger] = useState<RuleTrigger>("scribe_on_probation");
  const [action, setAction] = useState<RuleAction>("notify_chiefs");
  const [target, setTarget] = useState("");
  const managers = useRuleManagers();
  const { add } = useRuleMutations();
  const toast = useToast();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate({ trigger, action, targetUserId: action === "notify_user" ? target : null }, { onSuccess: () => toast("Rule added. It acts on new events from now on.") });
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor="rule-when">When this happens</Label>
        <NativeSelect id="rule-when" className="w-full" value={trigger} onChange={(e) => setTrigger(e.target.value as RuleTrigger)}>
          {RULE_TRIGGERS.map((t) => (
            <NativeSelectOption key={t} value={t}>
              {RULE_TRIGGER_LABELS[t]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="rule-then">Then do this</Label>
        <NativeSelect id="rule-then" className="w-full" value={action} onChange={(e) => setAction(e.target.value as RuleAction)}>
          {RULE_ACTIONS.map((a) => (
            <NativeSelectOption key={a} value={a}>
              {RULE_ACTION_LABELS[a]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <Button type="submit" disabled={add.isPending || (action === "notify_user" && !target)}>
        <Zap /> Add rule
      </Button>
      {action === "notify_user" && (
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="rule-who">Who to notify</Label>
          <NativeSelect id="rule-who" className="w-full" required value={target} onChange={(e) => setTarget(e.target.value)}>
            <NativeSelectOption value="">Pick a manager</NativeSelectOption>
            {(managers.data ?? []).map((m) => (
              <NativeSelectOption key={m.userId} value={m.userId}>
                {m.name} · {m.roleLabel}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
      {add.isError && <p className="text-destructive text-sm sm:col-span-3">{errorMessage(add.error)}</p>}
    </form>
  );
}

export function RulesCard() {
  const on = useFlag("automation_rules");
  const rules = useRules();
  const { toggle, remove } = useRuleMutations();
  if (!on) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automation rules</CardTitle>
        <CardDescription>
          Simple rules that run on their own every few minutes. They only send a notification or add a Task; they never change the schedule. Chief Scribe means the
          chiefs of the Divisions the scribe works in, or senior managers when there are none.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <AddRule />
        {rules.data && rules.data.length > 0 && (
          <ul className="divide-y rounded-md border" aria-label="Rules">
            {rules.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <Switch checked={r.enabled} onCheckedChange={(enabled) => toggle.mutate({ id: r.id, enabled })} aria-label={`${r.enabled ? "Turn off" : "Turn on"}: ${r.sentence}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{r.sentence}</p>
                  <p className="text-muted-foreground text-xs">{r.runs ? `Ran ${r.runs} time${r.runs === 1 ? "" : "s"}, last ${formatDateTime(r.lastRunAt!)}` : "Hasn't run yet"}</p>
                </div>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove: ${r.sentence}`} onClick={() => remove.mutate(r.id)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
