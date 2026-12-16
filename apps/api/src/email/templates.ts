/** Email Templates: seeding system templates per org and loading one by key. */
import { and, eq, isNotNull } from "drizzle-orm";
import { DEFAULT_SYSTEM_TEMPLATES, EMAIL_TEMPLATE_SYSTEM_KEYS, type EmailTemplateSystemKey } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";

export { renderTemplate } from "@scribe-ops/shared";

const t = schema.emailTemplates;

/** Inserts any missing system templates for the org (idempotent; never overwrites edits). */
export async function ensureSystemTemplates(env: Bindings, orgId: string): Promise<void> {
  const d = db(env.DB);
  const existing = await d.select({ key: t.systemKey }).from(t).where(and(eq(t.orgId, orgId), isNotNull(t.systemKey)));
  const have = new Set(existing.map((r) => r.key));
  const missing = EMAIL_TEMPLATE_SYSTEM_KEYS.filter((k) => !have.has(k));
  if (!missing.length) return;
  await d
    .insert(t)
    .values(
      missing.map((key) => {
        const def = DEFAULT_SYSTEM_TEMPLATES[key];
        return { id: newId("tpl"), orgId, systemKey: key, name: def.name, subject: def.subject, body: def.body };
      }),
    )
    .onConflictDoNothing();
}

/** The org's (possibly edited) version of a system template. */
export async function getSystemTemplate(env: Bindings, orgId: string, key: EmailTemplateSystemKey) {
  const find = () => db(env.DB).select().from(t).where(and(eq(t.orgId, orgId), eq(t.systemKey, key))).get();
  const row = await find();
  if (row) return row;
  await ensureSystemTemplates(env, orgId);
  const seeded = await find();
  if (!seeded) throw new Error(`system template ${key} missing`);
  return seeded;
}
