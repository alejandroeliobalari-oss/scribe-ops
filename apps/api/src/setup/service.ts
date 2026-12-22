/**
 * First-run setup (multi-company M4, docs/adr/0072). A company that signed up has one
 * company_setup row; a company without one (ScribeAmerica) has no setup. Most steps are read from
 * the company's own data, so doing the work anywhere in Roster ticks them; `marks` keeps what a
 * manager said by hand ("done", "skipped").
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { MEDICAL_SCRIBE_WORDS, SETUP_STEPS, setupStepTitle, type SetupProgress, type SetupStepId, type SetupStepState, type SetupView } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

const { companySetup } = schema;

type Row = { org_id: string; marks: string; finished_at: string | null } & Record<`has_${SetupStepId}`, number>;

/**
 * Every asked-for company's setup in one query. The ids travel as one JSON parameter, so a long
 * list stays inside D1's parameter limit. Raw SQL: each check is an EXISTS on that company's rows.
 */
async function readRows(DB: D1Database, orgIds: string[]): Promise<Row[]> {
  if (!orgIds.length) return [];
  const res = await DB.prepare(
    `SELECT s.org_id, s.marks, s.finished_at,
       o.logo_key IS NOT NULL AS has_details,
       (EXISTS (SELECT 1 FROM org_levels l WHERE l.org_id = s.org_id) AND NOT EXISTS (SELECT 1 FROM org_levels l WHERE l.org_id = s.org_id AND l.anchor = 'client')) AS has_who,
       EXISTS (SELECT 1 FROM org_words w WHERE w.org_id = s.org_id AND w.key = 'kit') AS has_kit,
       EXISTS (SELECT 1 FROM org_nodes n LEFT JOIN clients c ON c.id = n.id AND c.org_id = n.org_id WHERE n.org_id = s.org_id AND COALESCE(c.internal, 0) = 0) AS has_structure,
       EXISTS (SELECT 1 FROM sites x WHERE x.org_id = s.org_id) AS has_sites,
       EXISTS (SELECT 1 FROM scribes x WHERE x.org_id = s.org_id) AS has_people,
       (SELECT COUNT(*) FROM users u WHERE u.org_id = s.org_id AND u.removed_at IS NULL AND u.role IN ('account_manager', 'senior_chief', 'chief_scribe')) > 1 AS has_managers,
       EXISTS (SELECT 1 FROM google_connections g WHERE g.org_id = s.org_id) AS has_email
     FROM company_setup s JOIN orgs o ON o.id = s.org_id
     WHERE s.org_id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(orgIds))
    .all<Row>();
  return res.results;
}

function stepsOf(r: Row): SetupView["steps"] {
  const marks = JSON.parse(r.marks) as Partial<Record<SetupStepId, SetupStepState>>;
  return SETUP_STEPS.map((id) => {
    // Groups can only be built on a shape, so building them answers "who" too.
    const has = r[`has_${id}`] || (id === "who" && r.has_structure);
    return { id, state: has ? "done" : (marks[id] ?? "todo") };
  });
}

function viewOf(r: Row): SetupView {
  const steps = stepsOf(r);
  return { steps, done: steps.filter((s) => s.state !== "todo").length, total: steps.length, finishedAt: r.finished_at };
}

export async function setupView(DB: D1Database, orgId: string): Promise<SetupView | null> {
  const [row] = await readRows(DB, [orgId]);
  return row ? viewOf(row) : null;
}

/** For the owner console: how far each company got. Companies that never had setup are left out. */
export async function setupProgress(DB: D1Database, orgIds: string[]): Promise<Map<string, SetupProgress>> {
  const out = new Map<string, SetupProgress>();
  for (const r of await readRows(DB, orgIds)) {
    const v = viewOf(r);
    const next = v.finishedAt ? undefined : v.steps.find((s) => s.state === "todo");
    out.set(r.org_id, { done: v.done, total: v.total, next: next ? setupStepTitle(next.id, MEDICAL_SCRIBE_WORDS) : null, finishedAt: v.finishedAt });
  }
  return out;
}

/** One light lookup for /api/me. */
export async function isSettingUp(d: DB, orgId: string): Promise<boolean> {
  return !!(await d.select({ orgId: companySetup.orgId }).from(companySetup).where(and(eq(companySetup.orgId, orgId), isNull(companySetup.finishedAt))).get());
}

/** Notes what a manager said about a step. In one statement, so two managers ticking at once both count. */
export async function markStep(d: DB, orgId: string, step: SetupStepId, state: SetupStepState): Promise<void> {
  const path = `$.${step}`;
  await d
    .update(companySetup)
    .set({ marks: state === "todo" ? sql`json_remove(${companySetup.marks}, ${path})` : sql`json_set(${companySetup.marks}, ${path}, ${state})` })
    .where(eq(companySetup.orgId, orgId));
}

export async function setFinished(d: DB, orgId: string, finished: boolean): Promise<void> {
  await d.update(companySetup).set({ finishedAt: finished ? new Date().toISOString() : null }).where(eq(companySetup.orgId, orgId));
}
