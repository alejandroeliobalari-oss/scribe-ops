/**
 * Who may sign in. Pure rules, kept apart from I/O so they are easy to test.
 * Any Google account may try (the @scribeamerica.com-only rule was dropped, 2026-12-16);
 * only existing users (managers are invited from Settings > Team, docs/adr/0010), the first
 * manager (a Senior Chief Scribe) and invited Scribes get in. Scribes land in the
 * scribe portal, never the admin app (docs/adr/0009).
 */
export interface AdmissionInput {
  email: string;
  emailVerified: boolean;
  firstAdminEmail: string;
  existingUser: boolean;
  /** The existing user is a manager who was removed from the team (Settings > Team). */
  removedUser?: boolean;
  anyAdminExists: boolean;
  /** An active Scribe in the directory has this work email and no user yet. */
  invitedScribe: boolean;
}

export type Admission =
  | { ok: true; action: "existing" | "bootstrap_admin" | "link_scribe" }
  | { ok: false; reason: "unverified" | "not_invited" };

export function decideAdmission(i: AdmissionInput): Admission {
  const email = i.email.toLowerCase();
  if (!i.emailVerified) return { ok: false, reason: "unverified" };
  if (i.existingUser) return i.removedUser ? { ok: false, reason: "not_invited" } : { ok: true, action: "existing" };
  if (!i.anyAdminExists && i.firstAdminEmail && email === i.firstAdminEmail.toLowerCase())
    return { ok: true, action: "bootstrap_admin" };
  if (i.invitedScribe) return { ok: true, action: "link_scribe" };
  return { ok: false, reason: "not_invited" };
}
