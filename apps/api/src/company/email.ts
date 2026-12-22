/**
 * One email belongs to one company (docs/adr/0067, Ale 2026-12-22). These checks ask whether an
 * email is already a person in a company other than `orgId`, as a manager, Scribe, Client or
 * Provider login. They look at other companies on purpose and return only yes or no, so a refusal
 * never says which company has the email.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { schema, type DB } from "../db/client";

/** What a person sees when the email they typed belongs to another company. Names no company. */
export const OTHER_COMPANY_EMAIL = "That email already belongs to another company on Roster. Use a different email.";

export async function emailInOtherCompany(d: DB, orgId: string, email: string): Promise<boolean> {
  const found = await emailsInOtherCompanies(d, orgId, [email]);
  return found.size > 0;
}

/** The emails of `emails` (lowercased) that are already a person in another company. */
export async function emailsInOtherCompanies(d: DB, orgId: string, emails: string[]): Promise<Set<string>> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const out = new Set<string>();
  // D1 allows 100 bound values a statement: 90 emails plus the company.
  for (let i = 0; i < list.length; i += 90) {
    const part = list.slice(i, i + 90);
    const [users, scribes] = await Promise.all([
      d.select({ e: schema.users.email }).from(schema.users).where(and(ne(schema.users.orgId, orgId), inArray(schema.users.email, part))),
      d.select({ e: schema.scribes.workEmail }).from(schema.scribes).where(and(ne(schema.scribes.orgId, orgId), inArray(schema.scribes.workEmail, part))),
    ]);
    for (const r of [...users, ...scribes]) if (r.e) out.add(r.e.toLowerCase());
  }
  return out;
}

/** Whether any company already has this email (for making a new company, whose owner must be new to Roster). */
export async function emailOnRoster(d: DB, email: string): Promise<boolean> {
  return emailInOtherCompany(d, "", email);
}
