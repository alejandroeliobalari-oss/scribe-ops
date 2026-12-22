/** Time zones to pick from: US zones first, then every other zone the browser knows (Settings > Company, sign-up). */
import { US_TIMEZONES, tzLabel, zoneAbbreviation } from "@scribe-ops/shared";
import type { ComboOption } from "@/components/ui/combobox";

export function zoneOptions(current: string): ComboOption[] {
  const us = Object.keys(US_TIMEZONES);
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const rest = all.filter((z) => !us.includes(z));
  const list = [...new Set([...us, current, ...rest])];
  return list.map((z) => ({ value: z, label: tzLabel(z), detail: US_TIMEZONES[z] ? `${z} · ${zoneAbbreviation(z)}` : zoneAbbreviation(z) }));
}
