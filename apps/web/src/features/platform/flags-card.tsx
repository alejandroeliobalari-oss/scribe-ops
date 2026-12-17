/**
 * Owned by workstream 1 (platform). Settings > Features: turn new features on for one Division
 * first, then everyone (docs/adr/0015).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DivisionView, FeatureFlagState, FlagOverrideInput } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

const AUDIENCE: Record<FeatureFlagState["audience"], string> = { managers: "Managers", scribes: "Scribes", everyone: "Everyone" };

function useFlags() {
  return useQuery({ queryKey: liveKey("feature_flag"), queryFn: () => get<FeatureFlagState[]>("/api/flags") });
}

function useSetFlag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: FlagOverrideInput & { key: string }) => api(`/api/flags/${key}`, { method: "PUT", body: JSON.stringify(body) }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["feature_flag"] }), qc.invalidateQueries({ queryKey: ["me"] })]),
  });
}

const toValue = (v: boolean | null | undefined) => (v == null ? "" : v ? "on" : "off");
const fromValue = (v: string) => (v === "" ? null : v === "on");

export function FeatureFlagsCard() {
  const flags = useFlags();
  // Divisions come from Settings > Team; managers without it just see the org-wide choice.
  const divisions = useQuery({ queryKey: liveKey("division"), queryFn: () => get<DivisionView[]>("/api/team/divisions"), retry: false });
  const set = useSetFlag();
  const toast = useToast();
  if (!flags.data) return null;
  const save = (key: string, divisionId: string | null, value: string, label: string) =>
    set.mutate(
      { key, divisionId, enabled: fromValue(value) },
      { onSuccess: () => toast(`${label} updated`), onError: () => toast(`Couldn't change ${label}. Try again.`, "error") },
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Feature Flags</CardTitle>
        <CardDescription>
          Try a new feature with one Division first, then turn it on for everyone. A Division's choice wins over the choice for everyone.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {flags.data.map((f) => {
          const id = `flag-${f.key}`;
          return (
            <div key={f.key} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={id} className="text-sm font-medium">{f.label}</label>
                  <Badge variant="outline">{AUDIENCE[f.audience]}</Badge>
                </div>
                <p className="text-muted-foreground text-sm">{f.description}</p>
              </div>
              <NativeSelect id={id} value={toValue(f.org)} onChange={(e) => save(f.key, null, e.target.value, f.label)} disabled={set.isPending}>
                <NativeSelectOption value="">Everyone: default ({f.defaultOn ? "on" : "off"})</NativeSelectOption>
                <NativeSelectOption value="on">Everyone: on</NativeSelectOption>
                <NativeSelectOption value="off">Everyone: off</NativeSelectOption>
              </NativeSelect>
              {f.audience !== "scribes" && !f.orgOnly && !!divisions.data?.length && (
                <ul className="grid gap-2 sm:col-span-2 sm:grid-cols-2" aria-label={`${f.label} by Division`}>
                  {divisions.data.map((d) => {
                    const did = `${id}-${d.id}`;
                    const current = f.divisions.find((x) => x.divisionId === d.id)?.enabled;
                    return (
                      <li key={d.id} className="flex items-center justify-between gap-2">
                        <label htmlFor={did} className="text-muted-foreground truncate text-sm">{d.name}</label>
                        <NativeSelect id={did} value={toValue(current)} onChange={(e) => save(f.key, d.id, e.target.value, `${f.label} for ${d.name}`)} disabled={set.isPending}>
                          <NativeSelectOption value="">Same as everyone</NativeSelectOption>
                          <NativeSelectOption value="on">On</NativeSelectOption>
                          <NativeSelectOption value="off">Off</NativeSelectOption>
                        </NativeSelect>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
