import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

/**
 * Cheap to call as often as you like. The schema is deliberately not passed to drizzle(): that only
 * serves its `db.query.*` API, which Roster doesn't use, and it read all of the tables again on every
 * call, which was most of a small request's CPU time (Cloudflare's free plan allows 10 ms).
 */
export function db(d1: D1Database) {
  return drizzle(d1);
}
export type DB = ReturnType<typeof db>;
export { schema };

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}
export const nowIso = () => new Date().toISOString();
