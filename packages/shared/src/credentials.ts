/**
 * Credentials (readiness WS3, docs/adr/0058): the Credential Types in Settings (badges,
 * trainings, screenings, licences) grow three choices: when it expires, how many warning days,
 * whether a document is needed, and whether workers may add it themselves. A worker's own entry is
 * a Credential Submission: it counts only after a manager approves it, and only while unexpired.
 * Names, dates and a document only: never results or health details (docs/adr/0004).
 */
import { z } from "zod";
import type { RequirementState } from "./people";
import { normaliseHeader } from "./sheets";
import type { ImportField } from "./table-import";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

/** Files a credential document may be: photos from a phone, or a PDF. */
export const CREDENTIAL_DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export const CREDENTIAL_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const CREDENTIAL_DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*";

/** The form fields of a worker's submission (sent as multipart, with an optional `file`). */
export const CredentialSubmissionInput = z
  .object({
    typeId: z.string().min(1),
    /** The day it was done or issued. */
    completedOn: isoDate,
    /** Left empty: completedOn plus the type's renewal months. */
    expiresOn: isoDate.nullable().optional(),
  })
  .refine((v) => !v.expiresOn || v.expiresOn > v.completedOn, { message: "The expiry date must be after the date it was done.", path: ["expiresOn"] });
export type CredentialSubmissionInput = z.infer<typeof CredentialSubmissionInput>;

export const CredentialDecisionInput = z.object({
  /** Shown to the worker when declined ("The photo is blurry"). */
  reason: z.string().trim().max(300).optional(),
});

export const CREDENTIAL_SUBMISSION_STATUSES = ["pending", "approved", "declined", "withdrawn"] as const;
export type CredentialSubmissionStatus = (typeof CREDENTIAL_SUBMISSION_STATUSES)[number];

/** One entry waiting for (or decided by) a manager. */
export interface CredentialSubmissionView {
  id: string;
  scribeId: string;
  scribeName: string;
  typeId: string;
  typeName: string;
  completedOn: string;
  expiresOn: string | null;
  fileName: string | null;
  status: CredentialSubmissionStatus;
  reason: string | null;
  submittedAt: string;
  decidedAt: string | null;
  /** What Roster has now for this credential, so the manager sees what changes. */
  current: { completedOn: string | null; expiresOn: string | null; state: RequirementState };
}

/** One Credential Type as the worker sees it in the portal. */
export interface PortalCredentialView {
  typeId: string;
  name: string;
  state: RequirementState;
  completedOn: string | null;
  expiresOn: string | null;
  renewalMonths: number | null;
  remindDaysBefore: number;
  hasDocument: boolean;
  workerMayAdd: boolean;
  uploadRequired: boolean;
  pending: { id: string; completedOn: string; expiresOn: string | null; fileName: string | null; submittedAt: string } | null;
  /** The last entry a manager declined, if newer than the approved one. */
  declined: { reason: string | null; decidedAt: string } | null;
}

export interface PortalCredentials {
  credentials: PortalCredentialView[];
  /** Document uploads work here (needs file storage; the live site has none yet). */
  uploadsOn: boolean;
}

/** "Approving records Sam's TB test as done on Dec 2, expiring Dec 2, 2027." */
export function credentialOutcome(s: Pick<CredentialSubmissionView, "scribeName" | "typeName" | "completedOn" | "expiresOn">): string {
  const first = s.scribeName.split(" ")[0];
  return `Approving records ${first}'s ${s.typeName} as done on ${s.completedOn}${s.expiresOn ? `, expiring ${s.expiresOn}` : ", with no expiry"}.`;
}

// ---------------------------------------------------------------------------
// Spreadsheet import: credential dates next to the staff list (docs/adr/0058).

/** Mapping keys for a Credential Type's columns in the employees import. */
export const credentialDoneKey = (typeId: string) => `cred:${typeId}`;
export const credentialExpiresKey = (typeId: string) => `credx:${typeId}`;

/** Two optional columns per Credential Type: the date it was done, and when it expires. */
export function credentialImportFields(types: { id: string; name: string }[]): ImportField[] {
  return types.flatMap((t) => {
    const n = normaliseHeader(t.name);
    return [
      { key: credentialDoneKey(t.id), label: `${t.name}: date done`, help: "The day it was done or issued.", aliases: [n, `${n}date`, `${n}completed`, `${n}done`, `${n}issued`, `${n}completedon`] },
      { key: credentialExpiresKey(t.id), label: `${t.name}: expires`, help: "Empty: worked out from the renewal months.", aliases: [`${n}expires`, `${n}expiry`, `${n}expiration`, `${n}expirationdate`, `${n}expirydate`, `${n}expireson`] },
    ];
  });
}

/** Pre-fills credential columns from header names, never reusing a column already mapped. */
export function guessCredentialMapping(headers: string[], types: { id: string; name: string }[], taken: Iterable<number>): Record<string, number | null> {
  const norm = headers.map(normaliseHeader);
  const used = new Set(taken);
  const out: Record<string, number | null> = {};
  for (const f of credentialImportFields(types)) {
    const i = norm.findIndex((h, idx) => !used.has(idx) && f.aliases.includes(h));
    out[f.key] = i >= 0 ? i : null;
    if (i >= 0) used.add(i);
  }
  return out;
}

/** The Credential Type ids a mapping names, with their column indexes. */
export function credentialColumns(mapping: Record<string, number | null | undefined>): Map<string, { done: number | null; expires: number | null }> {
  const out = new Map<string, { done: number | null; expires: number | null }>();
  for (const [key, col] of Object.entries(mapping)) {
    const m = /^(credx?):(.+)$/.exec(key);
    if (!m || col === null || col === undefined) continue;
    const cur = out.get(m[2]!) ?? { done: null, expires: null };
    if (m[1] === "cred") cur.done = col;
    else cur.expires = col;
    out.set(m[2]!, cur);
  }
  return out;
}
