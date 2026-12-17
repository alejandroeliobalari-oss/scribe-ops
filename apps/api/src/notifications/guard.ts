/**
 * Blocks free text that looks like it holds patient identifiers (docs/adr/0004) on the
 * messaging fields: Shift Comments, Notices and Segment Messages. Uses the assistant's
 * masking patterns until the shared patient-info validator (workstream 1, SEC2) lands;
 * switch to it then.
 */
import { HTTPException } from "hono/http-exception";
import { maskPatientIdentifiers } from "../assistant/scrub";

export function looksLikePatientInfo(text: string): boolean {
  return maskPatientIdentifiers(text) !== text;
}

/** Throws a 422 { error: "patient_info" } if any of the texts looks like patient information. */
export function assertNoPatientInfo(...texts: (string | null | undefined)[]): void {
  if (texts.some((t) => t && looksLikePatientInfo(t))) {
    throw new HTTPException(422, { res: Response.json({ error: "patient_info" }, { status: 422 }) });
  }
}
