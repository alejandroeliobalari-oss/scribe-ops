import type { PatientInfoError } from "@scribe-ops/shared";
import { ApiError } from "./api";

/**
 * The message to show when the API refused text for patient information (422 patient_info,
 * docs/adr/0013), or null for any other error. Use in a mutation's onError.
 */
export function patientInfoMessage(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const body = e.body as PatientInfoError | null;
  if (body?.error !== "patient_info") return null;
  const why = body.findings[0]?.message ?? "It looks like patient information.";
  return `Not saved: ${why} Roster can't hold patient information. Remove it and try again.`;
}
