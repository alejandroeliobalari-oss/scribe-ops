/**
 * Who may sign in. Pure rules, kept apart from I/O so they are easy to test.
 */
export interface AdmissionInput {
  email: string;
  emailVerified: boolean;
  /** Google Workspace hosted domain claim ("hd"). */
  hostedDomain: string | undefined;
  allowedDomain: string;
  firstAdminEmail: string;
  existingUser: boolean;
  anyAdminExists: boolean;
  invitedScribe: boolean;
}

export type Admission =
  | { ok: true; action: "existing" | "bootstrap_admin" | "link_scribe" }
  | { ok: false; reason: "wrong_domain" | "unverified" | "not_invited" };

export function decideAdmission(i: AdmissionInput): Admission {
  const email = i.email.toLowerCase();
  const domain = i.allowedDomain.toLowerCase();
  if (!email.endsWith(`@${domain}`) || i.hostedDomain?.toLowerCase() !== domain)
    return { ok: false, reason: "wrong_domain" };
  if (!i.emailVerified) return { ok: false, reason: "unverified" };
  if (i.existingUser) return { ok: true, action: "existing" };
  if (!i.anyAdminExists && i.firstAdminEmail && email === i.firstAdminEmail.toLowerCase())
    return { ok: true, action: "bootstrap_admin" };
  if (i.invitedScribe) return { ok: true, action: "link_scribe" };
  return { ok: false, reason: "not_invited" };
}
