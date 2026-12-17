import { ShieldAlert } from "lucide-react";
import { NO_PATIENT_INFO_WARNING, checkPatientInfo } from "@scribe-ops/shared";
import { useDeferredValue, useMemo } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * Show above every notes field and upload area (docs/adr/0004). Pass the field's `value` to
 * check it as the person types (patient-info guard, docs/adr/0015): text the API would refuse
 * shows as an error, text that only might be patient data as a warning.
 */
export function NoPatientInfo({ value }: { value?: string | null } = {}) {
  const deferred = useDeferredValue(value ?? "");
  const findings = useMemo(() => checkPatientInfo(deferred), [deferred]);
  const blocking = findings.some((f) => f.severity === "block");
  return (
    <Alert variant={blocking ? "destructive" : "warning"}>
      <ShieldAlert />
      <AlertDescription>
        {findings.length === 0 ? (
          NO_PATIENT_INFO_WARNING
        ) : (
          <span aria-live="polite">
            {findings.map((f) => f.message).join(" ")}{" "}
            {blocking ? "Remove it to save: Roster can't hold patient information." : "Check this isn't patient information before you save."}
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}
