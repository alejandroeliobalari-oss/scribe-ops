import { emailMatchesDomains } from "@scribe-ops/shared";

/**
 * Who may sign in. Pure rules, kept apart from I/O so they are easy to test.
 * Any Google account may try (the @scribeamerica.com-only rule was dropped, 2026-12-16);
 * only existing users (managers are invited from Settings > Team, docs/adr/0011), the first
 * manager (a Senior Chief Scribe) and invited Scribes get in. Scribes land in the
 * scribe portal, never the admin app (docs/adr/0009).
 *
 * Companies (docs/adr/0067): these rules run once per company the email belongs to. A suspended
 * or closed company admits no one, and a company's sign-in rule (allowed email domains) applies
 * to its staff (managers and Scribes), never to Client or Provider logins, who use their own
 * organisation's email.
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
  /** The company's status; anything but active refuses. Absent = active. */
  companyStatus?: "active" | "suspended" | "closed";
  /** The company's sign-in rule; null or empty = any email. */
  signInDomains?: readonly string[] | null;
  /** The existing user is a Client or Provider login (exempt from the sign-in rule). */
  outsideLogin?: boolean;
}

export type Admission =
  | { ok: true; action: "existing" | "bootstrap_admin" | "link_scribe" }
  | { ok: false; reason: AdmissionRefusal };

export type AdmissionRefusal = "unverified" | "not_invited" | "wrong_domain" | "suspended" | "closed";

export function decideAdmission(i: AdmissionInput): Admission {
  const email = i.email.toLowerCase();
  if (!i.emailVerified) return { ok: false, reason: "unverified" };
  let action: "existing" | "link_scribe";
  if (i.existingUser) {
    if (i.removedUser) return { ok: false, reason: "not_invited" };
    action = "existing";
  } else if (!i.anyAdminExists && i.firstAdminEmail && email === i.firstAdminEmail.toLowerCase()) {
    return { ok: true, action: "bootstrap_admin" };
  } else if (i.invitedScribe) {
    action = "link_scribe";
  } else return { ok: false, reason: "not_invited" };
  if (i.companyStatus && i.companyStatus !== "active") return { ok: false, reason: i.companyStatus };
  if (!(action === "existing" && i.outsideLogin) && !emailMatchesDomains(email, i.signInDomains)) return { ok: false, reason: "wrong_domain" };
  return { ok: true, action };
}

/** When no company admits an email, the most useful reason to show: suspended, closed, then wrong domain, then not invited. */
export function bestRefusal(reasons: readonly AdmissionRefusal[]): AdmissionRefusal {
  for (const r of ["unverified", "suspended", "closed", "wrong_domain"] as const) if (reasons.includes(r)) return r;
  return "not_invited";
}
