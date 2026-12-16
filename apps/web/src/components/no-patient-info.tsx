import { ShieldAlert } from "lucide-react";
import { NO_PATIENT_INFO_WARNING } from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** Show above every notes field and upload area (docs/adr/0004). */
export function NoPatientInfo() {
  return (
    <Alert variant="warning">
      <ShieldAlert />
      <AlertDescription>{NO_PATIENT_INFO_WARNING}</AlertDescription>
    </Alert>
  );
}
