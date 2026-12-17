/**
 * API side of the patient-info guard (packages/shared/src/patient-info.ts, docs/adr/0015).
 * Zod schemas built with patientSafe() are handled for you by app.onError (422 patient_info).
 * For text that isn't parsed through a schema (uploads, pasted messages), call these.
 */
import { HTTPException } from "hono/http-exception";
import type { ZodError } from "zod";
import {
  PATIENT_INFO_ISSUE,
  blocks,
  checkPatientInfo,
  checkUpload,
  isTextUpload,
  type PatientInfoError,
  type PatientInfoFinding,
} from "@scribe-ops/shared";

function refuse(fields: string[], findings: PatientInfoFinding[]): never {
  const body: PatientInfoError = { error: "patient_info", fields, findings: findings.filter((f) => f.severity === "block") };
  throw new HTTPException(422, { res: Response.json(body, { status: 422 }) });
}

/** Throws 422 patient_info when any of the named texts has block-level findings. */
export function assertNoPatientInfo(texts: Record<string, string | null | undefined>): void {
  const bad: string[] = [];
  const all: PatientInfoFinding[] = [];
  for (const [field, text] of Object.entries(texts)) {
    const f = checkPatientInfo(text);
    if (blocks(f)) {
      bad.push(field);
      all.push(...f);
    }
  }
  if (bad.length) refuse(bad, all);
}

/** Throws 422 patient_info for an upload whose name, or text content when readable, looks like patient data. */
export async function assertUploadHasNoPatientInfo(file: File): Promise<void> {
  // Read at most 1 MB of text-like files; PDFs and images keep the "no patient info" tick box.
  const text = isTextUpload(file.type, file.name) ? (await file.slice(0, 1_000_000).text()) : null;
  const findings = checkUpload({ filename: file.name, text });
  if (blocks(findings)) refuse(["file"], findings);
}

/** If a ZodError came from patientSafe(), the 422 body to send instead of 400 invalid_input. */
export function patientInfoFromZod(err: ZodError): PatientInfoError | null {
  const issues = err.issues.filter((i) => i.code === "custom" && (i as { params?: Record<string, unknown> }).params?.[PATIENT_INFO_ISSUE]);
  if (!issues.length) return null;
  const findings = issues.flatMap((i) => ((i as { params?: Record<string, unknown> }).params?.[PATIENT_INFO_ISSUE] as PatientInfoFinding[]) ?? []);
  return { error: "patient_info", fields: issues.map((i) => i.path.join(".")), findings };
}
