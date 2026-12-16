/**
 * Who may sign in. Pure rules, kept apart from I/O so they are easy to test.
 * Roster is admin-only for now (Ale, 2026-12-16): Scribes no longer sign in, so only the
 * first Admin (bootstrap) and existing Admin users get in. Any Google account may try
 * (the @scribeamerica.com-only rule was dropped earlier the same day).
 */
export interface AdmissionInput {
  email: string;
  emailVerified: boolean;
  firstAdminEmail: string;
  /** Role of the existing user with this email, if there is one. */
  existingRole: "admin" | "scribe" | null;
  anyAdminExists: boolean;
}

export type Admission =
  | { ok: true; action: "existing" | "bootstrap_admin" }
  | { ok: false; reason: "unverified" | "not_invited" | "admin_only" };

export function decideAdmission(i: AdmissionInput): Admission {
  const email = i.email.toLowerCase();
  if (!i.emailVerified) return { ok: false, reason: "unverified" };
  if (i.existingRole === "admin") return { ok: true, action: "existing" };
  // Scribe accounts made before Roster went admin-only stay in the data but can't sign in.
  if (i.existingRole === "scribe") return { ok: false, reason: "admin_only" };
  if (!i.anyAdminExists && i.firstAdminEmail && email === i.firstAdminEmail.toLowerCase())
    return { ok: true, action: "bootstrap_admin" };
  return { ok: false, reason: "not_invited" };
}
