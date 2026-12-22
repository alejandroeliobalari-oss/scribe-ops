/** What Roster staff do in the owner console, kept for good (docs/adr/0071). */
import { desc, eq } from "drizzle-orm";
import type { OwnerLogEntry } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Staff } from "./staff";

const l = schema.ownerLog;

export async function logOwner(DB: D1Database, staff: Staff, action: string, summary: string, orgId: string | null = null): Promise<void> {
  await db(DB).insert(l).values({ id: newId("olg"), staffEmail: staff.email, staffName: staff.name, action, orgId, summary: summary.slice(0, 300), createdAt: new Date().toISOString() });
}

/** Newest first; one company's when `orgId` is given. */
export async function ownerLog(DB: D1Database, opts: { orgId?: string; limit?: number } = {}): Promise<OwnerLogEntry[]> {
  const rows = await db(DB)
    .select({ id: l.id, at: l.createdAt, who: l.staffName, summary: l.summary, orgId: l.orgId, company: schema.orgs.name })
    .from(l)
    .leftJoin(schema.orgs, eq(schema.orgs.id, l.orgId))
    .where(opts.orgId ? eq(l.orgId, opts.orgId) : undefined)
    .orderBy(desc(l.createdAt))
    .limit(opts.limit ?? 200);
  return rows.map((r) => ({ id: r.id, at: r.at, who: r.who, summary: r.summary, company: r.orgId && r.company ? { id: r.orgId, name: r.company } : null }));
}
