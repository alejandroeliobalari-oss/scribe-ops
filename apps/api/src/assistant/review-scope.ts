/**
 * Review Queue scope (audit 2026-12-19, docs/adr/0054): a manager sees and decides only the
 * suggestions about Scribes, Providers and Shifts they can see elsewhere in Roster. A Senior
 * Chief Scribe with assigned Clients no longer sees suggestions about other Clients' people.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { providerScope } from "../auth/scope";
import { visibleScribeIds } from "../clients/wall";

type Row = Pick<typeof schema.suggestions.$inferSelect, "scribeId" | "providerId" | "payload">;

function shiftIdOf(row: Row): string | undefined {
  const p = row.payload as { shiftId?: string; task?: { shiftId?: string | null } } | null;
  return p?.shiftId ?? p?.task?.shiftId ?? undefined;
}

/** A filter for suggestion rows: true when the signed-in manager may see and decide that one. */
export async function reviewScope(c: Context<AppEnv>, rows: Row[]): Promise<(row: Row) => boolean> {
  const d = db(c.env.DB);
  const [scribes, providers] = await Promise.all([visibleScribeIds(d, c.var.user), providerScope(c)]);
  if (scribes === "all" && providers === "all") return () => true;
  const shiftIds = [...new Set(rows.flatMap((r) => (shiftIdOf(r) ? [shiftIdOf(r)!] : [])))];
  const shiftProvider = new Map<string, string | null>();
  for (let i = 0; i < shiftIds.length; i += 80) {
    const part = shiftIds.slice(i, i + 80);
    const found = await d
      .select({ id: schema.shifts.id, providerId: schema.shifts.providerId })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.orgId, c.var.user.orgId), inArray(schema.shifts.id, part)));
    for (const s of found) shiftProvider.set(s.id, s.providerId);
  }
  const providerOk = (id: string | null | undefined) => providers === "all" || (!!id && providers.includes(id));
  return (row) => {
    if (row.scribeId && scribes !== "all" && !scribes.has(row.scribeId)) return false;
    if (row.providerId && !providerOk(row.providerId)) return false;
    const shiftId = shiftIdOf(row);
    if (shiftId && shiftProvider.has(shiftId) && !providerOk(shiftProvider.get(shiftId))) return false;
    return true;
  };
}
