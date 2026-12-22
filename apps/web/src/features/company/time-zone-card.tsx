/**
 * Settings > Company: the company's time zone (multi-company M2, docs/adr/0068). "Today", the
 * hours reminders and emails go out at, and dates on every page follow it. Saves as you pick.
 * Uses the kit's Combobox (no new component): US zones first, then every other zone the browser knows.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { tzLabel, zoneAbbreviation } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { api } from "@/lib/api";
import { useCan, useOrgZone } from "@/lib/auth";
import { errorMessage } from "@/features/directory/shared";
import { zoneOptions } from "./zone-options";

export function CompanyTimeZoneCard() {
  const zone = useOrgZone();
  const canEdit = useCan("settings");
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (timezone: string) => api("/api/company/time-zone", { method: "PUT", body: JSON.stringify({ timezone }) }),
    onSuccess: async (_r, timezone) => {
      // /api/me carries the zone; every page reads it from there.
      await qc.invalidateQueries({ queryKey: ["me"] });
      toast(`Time zone set to ${tzLabel(timezone)}.`);
    },
    onError: (e: unknown) => toast(errorMessage(e)),
  });
  return (
    <Card id="time-zone">
      <CardHeader>
        <CardTitle>Time zone</CardTitle>
        <CardDescription>
          "Today", the hours reminders and emails go out at, pay period cutoffs and dates across Roster follow this zone. Each site keeps its own zone for its shift times.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Field id="company-tz" label="Company time zone" hint={`Now ${zoneAbbreviation(zone)}.`} className="max-w-md">
          <Combobox
            value={zone}
            options={zoneOptions(zone)}
            onValueChange={(v) => v && v !== zone && save.mutate(v)}
            disabled={!canEdit || save.isPending}
            placeholder="Find a time zone"
          />
        </Field>
      </CardContent>
    </Card>
  );
}
