/**
 * Only companies that are open (docs/adr/0071). A suspended or closed company's jobs, queued
 * messages and public links stop until it is resumed; nothing is deleted.
 */
import { sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

/** A where-condition: `orgIdColumn` belongs to an active company. */
export const inActiveCompany = (orgIdColumn: SQLiteColumn): SQL => sql`${orgIdColumn} IN (SELECT id FROM orgs WHERE status = 'active')`;
