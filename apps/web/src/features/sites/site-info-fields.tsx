/**
 * Site info for Scribes (POR9, workstream 5): entrance, parking, badge (SCR4), clinic contact and EHR,
 * written once per Site and shown on the portal's prep card. Used by the Sites editor.
 */
import type { Site } from "@scribe-ops/shared";
import { SITE_INFO_FIELDS, SITE_INFO_LABEL } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Field = (typeof SITE_INFO_FIELDS)[number];
export type SiteInfoForm = Record<Field, string>;

const PLACEHOLDER: Record<Field, string> = {
  entrance: "e.g. Staff door on the east side, badge in at security",
  parking: "e.g. Garage B, levels 3–4; validate at the front desk",
  badge: "e.g. Pick up a visitor badge at security on your first day",
  clinicContact: "e.g. Front desk, 555-0100",
  ehr: "e.g. Epic",
};

export function siteInfoForm(site: Partial<Record<Field, string | null>>): SiteInfoForm {
  return { entrance: site.entrance ?? "", parking: site.parking ?? "", badge: site.badge ?? "", clinicContact: site.clinicContact ?? "", ehr: site.ehr ?? "" };
}

export function siteInfoPayload(f: SiteInfoForm): Pick<Site, Field> {
  return {
    entrance: f.entrance.trim() || null,
    parking: f.parking.trim() || null,
    badge: f.badge.trim() || null,
    clinicContact: f.clinicContact.trim() || null,
    ehr: f.ehr.trim() || null,
  };
}

export function SiteInfoFields({ value, onChange, className }: { value: SiteInfoForm; onChange: (v: SiteInfoForm) => void; className?: string }) {
  return (
    <fieldset className={cn("space-y-2 rounded-control border p-3", className)}>
      <legend className="px-1 text-xs font-medium">Shown to scribes before their shift</legend>
      <NoPatientInfo />
      <div className="grid gap-stack sm:grid-cols-2">
        {SITE_INFO_FIELDS.map((f) => (
          <div key={f} className="space-y-1">
            <Label htmlFor={`site-${f}`} className="text-xs">
              {SITE_INFO_LABEL[f]}
            </Label>
            <Input
              id={`site-${f}`}
              placeholder={PLACEHOLDER[f]}
              maxLength={f === "ehr" ? 60 : 300}
              value={value[f]}
              onChange={(e) => onChange({ ...value, [f]: e.target.value })}
            />
          </div>
        ))}
      </div>
    </fieldset>
  );
}
