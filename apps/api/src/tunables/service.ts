/**
 * Settings for numbers that used to be fixed in code (docs/adr/0052). Only changed values are
 * stored; getTunables() fills in the defaults from TUNABLE_FIELDS in @scribe-ops/shared.
 */
import { and, eq, inArray } from "drizzle-orm";
import { cleanTunable, DEFAULT_TUNABLES, resolveTunables, tunableProblems, type Tunables, type TunablesInput } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

export async function getTunables(d: DB, orgId: string): Promise<Tunables> {
  const rows = await d.select({ key: schema.orgTunables.key, value: schema.orgTunables.value }).from(schema.orgTunables).where(eq(schema.orgTunables.orgId, orgId)).all();
  return resolveTunables(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

export class TunablesError extends Error {}

/** Saves the given values. A value equal to its default removes the row, so the default can change later. */
export async function saveTunables(d: DB, orgId: string, input: TunablesInput): Promise<Tunables> {
  const current = await getTunables(d, orgId);
  const next: Record<string, number | string> = { ...current };
  for (const [k, v] of Object.entries(input)) {
    const c = cleanTunable(k, v);
    if (c === undefined) throw new TunablesError(`That value doesn't fit: ${k}.`);
    next[k] = c;
  }
  const problems = tunableProblems(next as Tunables);
  if (problems.length) throw new TunablesError(problems[0]!.message);
  const keys = Object.keys(input);
  const reset = keys.filter((k) => next[k] === (DEFAULT_TUNABLES as Record<string, unknown>)[k]);
  const keep = keys.filter((k) => !reset.includes(k));
  if (reset.length) await d.delete(schema.orgTunables).where(and(eq(schema.orgTunables.orgId, orgId), inArray(schema.orgTunables.key, reset)));
  for (const k of keep) {
    await d
      .insert(schema.orgTunables)
      .values({ orgId, key: k, value: next[k]! })
      .onConflictDoUpdate({ target: [schema.orgTunables.orgId, schema.orgTunables.key], set: { value: next[k]! } });
  }
  return next as Tunables;
}
