/**
 * Shift rules (readiness WS5, docs/adr/0064): the org's list of what a person needs before working
 * a Shift, in versions (draft, published, retired), and the one place every assignment path asks
 * "does this person meet the rules for this Shift?".
 *
 * An org with no saved versions uses DEFAULT_SHIFT_RULES (provider language and gender, warn),
 * which is what Roster did before, so nothing changes until someone publishes their own list.
 *
 * Who reads the result:
 * - shifts/warnings.ts (manager assign warnings, portal pickups, Reply YES) through ruleWarningsFor;
 * - coverage/facts.ts (Smart Assign, Coverage board, auto-draft) through ruleContext;
 * - assertNoHardBlock, called wherever a manager gives someone a Shift (updateShift, new Shifts,
 *   approving pickups, swaps, auto-draft), refuses a Shift a hard-block rule stops.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  DEFAULT_SHIFT_RULES,
  ShiftRulesInput,
  diffRules,
  effectiveNeeds,
  localDate,
  ruleMisses,
  ruleWarnings,
  describeRule,
  dateFormat,
  type RuleFacts,
  type RuleNames,
  type RuleShift,
  type ShiftNeeds,
  type ShiftRule,
  type ShiftRulesPreview,
  type ShiftRulesVersionView,
  type ShiftRulesView,
  type ShiftWarning,
} from "@scribe-ops/shared";
import { newId, nowIso, schema, type DB } from "../db/client";

import { ensureStructure } from "../structure/service";
import { defaultPathId, ensurePaths } from "../training-steps/service";
import { orgZone } from "../org-zone";

const { shiftRuleVersions: versions, scribes, shifts, sites, providers } = schema;
type VersionRow = typeof versions.$inferSelect;
const rulesOf = (v: Pick<VersionRow, "rules">) => ShiftRulesInput.parse(v.rules);

/** "Mon, Jan 5, 8:00 AM" in the Site's time zone (activity/record's shiftWhen, which this module can't import: it pulls in the live hub). */
const whenFmt = new Map<string, Intl.DateTimeFormat>();
function shiftWhen(startsAt: string, timeZone: string): string {
  let f = whenFmt.get(timeZone);
  if (!f) whenFmt.set(timeZone, (f = dateFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })));
  return f.format(new Date(startsAt));
}

const DEFAULT_VERSION: ShiftRulesVersionView = { id: "default", number: 0, status: "published", rules: DEFAULT_SHIFT_RULES, publishedAt: null, publishedByName: "Roster", updatedAt: null };

function versionView(v: VersionRow): ShiftRulesVersionView {
  return { id: v.id, number: v.number, status: v.status, rules: rulesOf(v), publishedAt: v.publishedAt, publishedByName: v.publishedByName, updatedAt: v.updatedAt };
}

async function versionsOf(d: DB, orgId: string): Promise<VersionRow[]> {
  return d.select().from(versions).where(eq(versions.orgId, orgId)).orderBy(desc(versions.number));
}

/** The rules that apply now (the published version, or Roster's defaults). */
export async function publishedRules(d: DB, orgId: string): Promise<ShiftRule[]> {
  const row = await d.select({ rules: versions.rules }).from(versions).where(and(eq(versions.orgId, orgId), eq(versions.status, "published"))).get();
  return row ? rulesOf(row) : DEFAULT_SHIFT_RULES;
}

// ---------------------------------------------------------------------------
// What Roster knows about people and Sites, for a set of rules

export interface RuleContext {
  rules: ShiftRule[];
  names: RuleNames;
  /** The Site's group and every group above it. */
  nodesOf(siteId: string): string[];
  factsOf(scribeId: string): RuleFacts;
}

/**
 * Loads only what the rules ask about, for these people (all active people when scribeIds is
 * "active"). A fixed number of queries, however many people (D1 limits queries per request).
 */
export async function ruleContext(d: DB, orgId: string, rules: ShiftRule[], scribeIds: string[] | "active"): Promise<RuleContext> {
  const kinds = new Set(rules.map((r) => r.kind));
  const typeIds = [...new Set(rules.flatMap((r) => (r.kind === "credential" && r.requirementTypeId ? [r.requirementTypeId] : [])))];
  const pathIds = [...new Set(rules.flatMap((r) => (r.kind === "training" && r.trainingPathId ? [r.trainingPathId] : [])))];
  const byNode = rules.some((r) => r.scope.kind === "node");
  const ids = scribeIds === "active" ? null : [...new Set(scribeIds)];
  const who = (col: typeof scribes.id) => (ids ? inArray(col, ids.length ? ids : ["-"]) : eq(scribes.active, true));
  const none = Promise.resolve([] as never[]);

  const [people, creds, trained, checklists, nodes, siteNodeRows, typeNames, pathNames, siteNames] = await Promise.all([
    kinds.has("provider_needs") || kinds.has("training")
      ? d.select({ id: scribes.id, languages: scribes.languages, gender: scribes.gender }).from(scribes).where(and(eq(scribes.orgId, orgId), who(scribes.id)))
      : none,
    typeIds.length
      ? d
          .select({ scribeId: schema.scribeRequirements.scribeId, typeId: schema.scribeRequirements.typeId, expiresOn: schema.scribeRequirements.expiresOn })
          .from(schema.scribeRequirements)
          .innerJoin(scribes, eq(scribes.id, schema.scribeRequirements.scribeId))
          .where(and(eq(schema.scribeRequirements.orgId, orgId), inArray(schema.scribeRequirements.typeId, typeIds), isNotNull(schema.scribeRequirements.completedOn), who(scribes.id)))
      : none,
    kinds.has("site_training")
      ? d
          .select({ scribeId: schema.siteTrainings.scribeId, siteId: schema.siteTrainings.siteId })
          .from(schema.siteTrainings)
          .innerJoin(scribes, eq(scribes.id, schema.siteTrainings.scribeId))
          .where(and(eq(scribes.orgId, orgId), who(scribes.id)))
      : none,
    pathIds.length
      ? d
          .select({ scribeId: schema.firstWeekChecklists.scribeId, pathId: schema.firstWeekChecklists.pathId, completedAt: schema.firstWeekChecklists.completedAt })
          .from(schema.firstWeekChecklists)
          .innerJoin(scribes, eq(scribes.id, schema.firstWeekChecklists.scribeId))
          .where(and(eq(schema.firstWeekChecklists.orgId, orgId), who(scribes.id)))
      : none,
    byNode ? d.select({ id: schema.orgNodes.id, parentId: schema.orgNodes.parentId, name: schema.orgNodes.name }).from(schema.orgNodes).where(eq(schema.orgNodes.orgId, orgId)) : none,
    byNode ? d.select({ siteId: schema.siteNodes.siteId, nodeId: schema.siteNodes.nodeId }).from(schema.siteNodes).where(eq(schema.siteNodes.orgId, orgId)) : none,
    typeIds.length ? d.select({ id: schema.requirementTypes.id, name: schema.requirementTypes.name }).from(schema.requirementTypes).where(and(eq(schema.requirementTypes.orgId, orgId), inArray(schema.requirementTypes.id, typeIds))) : none,
    pathIds.length ? d.select({ id: schema.trainingPaths.id, name: schema.trainingPaths.name }).from(schema.trainingPaths).where(and(eq(schema.trainingPaths.orgId, orgId), inArray(schema.trainingPaths.id, pathIds))) : none,
    kinds.has("site_training") || rules.some((r) => r.scope.kind === "site") ? d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)) : none,
  ]);

  const traits = new Map(people.map((p) => [p.id, p]));
  const credBy = new Map<string, Map<string, string | null>>();
  for (const c of creds) {
    const m = credBy.get(c.scribeId) ?? new Map<string, string | null>();
    m.set(c.typeId, c.expiresOn);
    credBy.set(c.scribeId, m);
  }
  const trainedBy = new Map<string, Set<string>>();
  for (const t of trained) trainedBy.set(t.scribeId, (trainedBy.get(t.scribeId) ?? new Set()).add(t.siteId));
  // A finished checklist counts for its path. People with no checklist at all were onboarded
  // before training paths existed: they count as having finished the default path.
  const defaultPath = defaultPathId(orgId);
  const finishedBy = new Map<string, Set<string>>();
  const started = new Set<string>();
  for (const c of checklists) {
    started.add(c.scribeId);
    if (c.completedAt) finishedBy.set(c.scribeId, (finishedBy.get(c.scribeId) ?? new Set()).add(c.pathId ?? defaultPath));
  }
  const parent = new Map(nodes.map((n) => [n.id, n.parentId]));
  const nodeOfSite = new Map(siteNodeRows.map((r) => [r.siteId, r.nodeId]));
  const chains = new Map<string, string[]>();
  const nm = (rows: { id: string; name: string }[]) => {
    const m = new Map(rows.map((r) => [r.id, r.name]));
    return (id: string) => m.get(id);
  };

  return {
    rules,
    names: { credential: nm(typeNames), path: nm(pathNames), site: nm(siteNames), node: nm(nodes) },
    nodesOf(siteId) {
      let chain = chains.get(siteId);
      if (!chain) {
        chain = [];
        for (let n = nodeOfSite.get(siteId) ?? null; n && !chain.includes(n); n = parent.get(n) ?? null) chain.push(n);
        chains.set(siteId, chain);
      }
      return chain;
    },
    factsOf(scribeId) {
      const t = traits.get(scribeId);
      const finished = new Set(finishedBy.get(scribeId) ?? []);
      if (!started.has(scribeId)) finished.add(defaultPath);
      return { languages: t?.languages, gender: t?.gender, credentials: credBy.get(scribeId), trainedSiteIds: trainedBy.get(scribeId), finishedPathIds: finished };
    },
  };
}

/** A Shift as the rules see it. */
export interface RuleCandidate {
  id: string;
  siteId: string;
  startsAt: string;
  timezone: string;
  needs?: ShiftNeeds;
  remote?: boolean;
}

export function ruleShift(ctx: RuleContext, c: RuleCandidate): RuleShift {
  return { siteId: c.siteId, nodeIds: ctx.nodesOf(c.siteId), date: localDate(c.startsAt, c.timezone), needs: c.needs, remote: c.remote };
}

/** Shift-rule warnings for one person and some Shifts, by Shift id. */
export async function ruleWarningsFor(d: DB, orgId: string, scribeId: string, candidates: RuleCandidate[], rules?: ShiftRule[]): Promise<Map<string, ShiftWarning[]>> {
  const out = new Map<string, ShiftWarning[]>();
  const list = rules ?? (await publishedRules(d, orgId));
  if (!list.length || !candidates.length) return out;
  const ctx = await ruleContext(d, orgId, list, [scribeId]);
  const facts = ctx.factsOf(scribeId);
  for (const c of candidates) out.set(c.id, ruleWarnings(ruleMisses(list, facts, ruleShift(ctx, c), ctx.names)));
  return out;
}

/** Saved Shifts as RuleCandidates (with their own or their Provider's language and gender). */
export async function ruleCandidates(d: DB, orgId: string, shiftIds: string[]): Promise<RuleCandidate[]> {
  const zone = await orgZone(d, orgId);
  if (!shiftIds.length) return [];
  const rows = await d
    .select({
      id: shifts.id,
      siteId: shifts.siteId,
      startsAt: shifts.startsAt,
      tz: sites.timezone,
      remote: shifts.remote,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, shiftIds)));
  return rows.map((r) => ({ id: r.id, siteId: r.siteId, startsAt: r.startsAt, timezone: r.tz || zone, remote: r.remote, needs: effectiveNeeds(r, { language: r.pLanguage, genderPreference: r.pGender }) }));
}

/**
 * Refuses (409 rule_block) giving this Shift to this person when a hard-block rule stops it.
 * Pass the Shift as it will be (a new or moved Shift) or its id. Warn rules never refuse here.
 */
export async function assertNoHardBlock(
  d: DB,
  orgId: string,
  scribeId: string | null | undefined,
  shift: string | { id: string; siteId: string; startsAt: string; remote?: boolean; providerId?: string; language?: string | null; genderPreference?: "female" | "male" | null },
): Promise<void> {
  const zone = await orgZone(d, orgId);
  if (!scribeId) return;
  const rules = (await publishedRules(d, orgId)).filter((r) => r.mode === "block");
  if (!rules.length) return;
  let candidate: RuleCandidate | undefined;
  if (typeof shift === "string") candidate = (await ruleCandidates(d, orgId, [shift]))[0];
  else {
    const [p, site] = await Promise.all([
      shift.providerId ? d.select({ language: providers.language, genderPreference: providers.genderPreference }).from(providers).where(and(eq(providers.id, shift.providerId), eq(providers.orgId, orgId))).get() : undefined,
      d.select({ tz: sites.timezone }).from(sites).where(and(eq(sites.id, shift.siteId), eq(sites.orgId, orgId))).get(),
    ]);
    candidate = {
      id: shift.id,
      siteId: shift.siteId,
      startsAt: shift.startsAt,
      timezone: site?.tz || zone,
      remote: shift.remote,
      needs: effectiveNeeds({ language: shift.language ?? null, genderPreference: shift.genderPreference ?? null }, p ?? {}),
    };
  }
  if (!candidate) return;
  const misses = (await ruleWarningsFor(d, orgId, scribeId, [candidate], rules)).get(candidate.id) ?? [];
  if (misses.length) {
    const message = `A shift rule stops this: ${misses.map((m) => m.message).join("; ")}.`;
    throw new HTTPException(409, { res: Response.json({ error: "rule_block", message, reasons: misses.map((m) => m.message) }, { status: 409 }) });
  }
}

/** True when a hard-block rule stops this person working this Shift (for batch tools that skip instead of failing). */
export async function hardBlocked(d: DB, orgId: string, scribeId: string, shiftId: string): Promise<boolean> {
  try {
    await assertNoHardBlock(d, orgId, scribeId, shiftId);
    return false;
  } catch (e) {
    if (e instanceof HTTPException && e.status === 409) return true;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Settings > Shift rules

export async function getRulesView(d: DB, orgId: string): Promise<ShiftRulesView> {
  await ensurePaths(d, orgId);
  const [all, structure, creds, paths, siteRows] = await Promise.all([
    versionsOf(d, orgId),
    ensureStructure(d, orgId),
    // The credential list, with its starter list the first time (as Settings > Attendance does).
    // Loaded late: attendance/people reaches the live hub, which shifts/service (our caller) must not import.
    import("../attendance/people").then(({ listRequirementTypes }) => listRequirementTypes(d, orgId)).then((rows) => rows.map((r) => ({ id: r.id, name: r.name }))),
    d.select({ id: schema.trainingPaths.id, name: schema.trainingPaths.name }).from(schema.trainingPaths).where(and(eq(schema.trainingPaths.orgId, orgId), isNull(schema.trainingPaths.archivedAt))).orderBy(desc(schema.trainingPaths.isDefault), asc(schema.trainingPaths.name)),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)).orderBy(asc(sites.name)),
  ]);
  const published = all.find((v) => v.status === "published");
  const draft = all.find((v) => v.status === "draft");
  // Groups in tree order (parents before children), with their Level's name for the picker.
  const levelName = new Map(structure.levels.map((l) => [l.id, l.name]));
  const kids = new Map<string | null, typeof structure.nodes>();
  for (const n of structure.nodes) kids.set(n.parentId ?? null, [...(kids.get(n.parentId ?? null) ?? []), n]);
  const ordered: ShiftRulesView["options"]["nodes"] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const n of [...(kids.get(parentId) ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      ordered.push({ id: n.id, name: n.name, levelName: levelName.get(n.levelId) ?? "", depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return {
    published: published ? versionView(published) : DEFAULT_VERSION,
    draft: draft ? versionView(draft) : null,
    history: all.filter((v) => v.status === "retired").map((v) => ({ id: v.id, number: v.number, publishedAt: v.publishedAt, publishedByName: v.publishedByName })),
    options: { credentials: creds, paths, sites: siteRows, nodes: ordered },
  };
}

/** Every id a rule points at must be this org's. */
async function checkRefs(d: DB, orgId: string, rules: ShiftRule[]): Promise<string | null> {
  const ids = (pick: (r: ShiftRule) => string | null | undefined) => [...new Set(rules.map(pick).filter((x): x is string => !!x))];
  const types = ids((r) => (r.kind === "credential" ? r.requirementTypeId : null));
  const paths = ids((r) => (r.kind === "training" ? r.trainingPathId : null));
  const siteIds = ids((r) => (r.scope.kind === "site" ? r.scope.siteId : null));
  const nodeIds = ids((r) => (r.scope.kind === "node" ? r.scope.nodeId : null));
  const count = async (table: typeof schema.requirementTypes | typeof schema.trainingPaths | typeof sites | typeof schema.orgNodes, list: string[]) =>
    list.length ? (await d.select({ id: table.id }).from(table).where(and(eq(table.orgId, orgId), inArray(table.id, list)))).length : 0;
  if ((await count(schema.requirementTypes, types)) !== types.length) return "That credential no longer exists.";
  if ((await count(schema.trainingPaths, paths)) !== paths.length) return "That training path no longer exists.";
  if ((await count(sites, siteIds)) !== siteIds.length) return "That site no longer exists.";
  if ((await count(schema.orgNodes, nodeIds)) !== nodeIds.length) return "That group no longer exists.";
  return null;
}

export async function saveRulesDraft(d: DB, orgId: string, raw: unknown): Promise<ShiftRulesVersionView | { error: string }> {
  const rules = ShiftRulesInput.parse(raw);
  const bad = await checkRefs(d, orgId, rules);
  if (bad) return { error: bad };
  const all = await versionsOf(d, orgId);
  const draft = all.find((v) => v.status === "draft");
  const value = rules as unknown as Record<string, unknown>[];
  const at = nowIso();
  if (draft) {
    await d.update(versions).set({ rules: value, updatedAt: at }).where(eq(versions.id, draft.id));
    return versionView({ ...draft, rules: value, updatedAt: at });
  }
  const row = { id: newId("srv"), orgId, number: (all[0]?.number ?? 0) + 1, status: "draft" as const, rules: value, updatedAt: at };
  await d.insert(versions).values(row);
  return versionView({ ...row, publishedAt: null, publishedBy: null, publishedByName: null, createdAt: at });
}

export async function discardRulesDraft(d: DB, orgId: string): Promise<void> {
  await d.delete(versions).where(and(eq(versions.orgId, orgId), eq(versions.status, "draft")));
}

export async function publishRulesDraft(d: DB, orgId: string, by: { userId: string; name: string }): Promise<ShiftRulesVersionView | "no_draft"> {
  const draft = await d.select().from(versions).where(and(eq(versions.orgId, orgId), eq(versions.status, "draft"))).get();
  if (!draft) return "no_draft";
  const at = nowIso();
  await d.update(versions).set({ status: "retired" }).where(and(eq(versions.orgId, orgId), eq(versions.status, "published")));
  await d.update(versions).set({ status: "published", publishedAt: at, publishedBy: by.userId, publishedByName: by.name, updatedAt: at }).where(eq(versions.id, draft.id));
  return versionView({ ...draft, status: "published", publishedAt: at, publishedByName: by.name, updatedAt: at });
}

// ---------------------------------------------------------------------------
// Impact preview

/** How far ahead the preview looks. */
export const PREVIEW_DAYS = 14;
const DAY_MS = 86_400_000;
const NAMES = 12;

/**
 * What publishing the draft would do over the next two weeks: Shifts already given to someone a
 * new hard block stops (Roster leaves them, a manager decides), assigned Shifts that would newly
 * warn, and people newly kept off (or let back onto) open Shifts. Plus, per rule, who doesn't
 * meet it today.
 */
export async function previewRules(d: DB, orgId: string): Promise<ShiftRulesPreview | "no_draft"> {
  const zone = await orgZone(d, orgId);
  const all = await versionsOf(d, orgId);
  const draftRow = all.find((v) => v.status === "draft");
  if (!draftRow) return "no_draft";
  const pub = all.find((v) => v.status === "published");
  const before = pub ? rulesOf(pub) : DEFAULT_SHIFT_RULES;
  const after = rulesOf(draftRow);
  const now = Date.now();
  const from = new Date(now).toISOString();
  const to = new Date(now + PREVIEW_DAYS * DAY_MS).toISOString();

  const [ctx, people, upcoming] = await Promise.all([
    ruleContext(d, orgId, [...before, ...after], "active"),
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))).orderBy(asc(scribes.name)),
    d
      .select({
        id: shifts.id,
        siteId: shifts.siteId,
        startsAt: shifts.startsAt,
        tz: sites.timezone,
        remote: shifts.remote,
        status: shifts.status,
        scribeId: shifts.scribeId,
        providerName: providers.name,
        language: shifts.language,
        genderPreference: shifts.genderPreference,
        pLanguage: providers.language,
        pGender: providers.genderPreference,
      })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), ne(shifts.status, "cancelled"), eq(shifts.draft, false), gte(shifts.startsAt, from), lte(shifts.startsAt, to)))
      .orderBy(asc(shifts.startsAt))
      .limit(2000),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const shiftOf = (s: (typeof upcoming)[number]) =>
    ruleShift(ctx, { id: s.id, siteId: s.siteId, startsAt: s.startsAt, timezone: s.tz || zone, remote: s.remote, needs: effectiveNeeds(s, { language: s.pLanguage, genderPreference: s.pGender }) });

  const assignedBlocked: ShiftRulesPreview["assignedBlocked"] = [];
  let assignedWarnedCount = 0;
  const open = upcoming.filter((s) => s.status === "open");
  for (const s of upcoming) {
    if (s.status !== "assigned" || !s.scribeId || !names.has(s.scribeId)) continue;
    const f = ctx.factsOf(s.scribeId);
    const rs = shiftOf(s);
    const was = ruleMisses(before, f, rs, ctx.names);
    const will = ruleMisses(after, f, rs, ctx.names);
    const newBlock = will.find((m) => m.mode === "block" && !was.some((w) => w.mode === "block" && w.message === m.message));
    if (newBlock) assignedBlocked.push({ shiftId: s.id, when: shiftWhen(s.startsAt, s.tz || zone), providerName: s.providerName, scribeName: names.get(s.scribeId)!, reason: newBlock.message });
    else if (will.length > was.length) assignedWarnedCount++;
  }
  // Open Shifts: who loses (or gains) at least one they could pick up before.
  const keptOff = new Set<string>();
  const letIn = new Set<string>();
  for (const p of people) {
    const f = ctx.factsOf(p.id);
    for (const s of open) {
      const rs = shiftOf(s);
      const could = ruleMisses(before, f, rs).length === 0;
      const can = ruleMisses(after, f, rs).length === 0;
      if (could && !can) keptOff.add(p.id);
      if (!could && can) letIn.add(p.id);
      if (keptOff.has(p.id) && letIn.has(p.id)) break;
    }
  }
  // Per rule: people who don't meet it today. Credentials and training don't depend on the Shift;
  // site training and provider preferences do, so those show no count.
  const today = localDate(new Date(now).toISOString(), zone);
  const perRule = after.map((r) => {
    const personal = r.kind === "credential" || r.kind === "training";
    const missing = personal ? people.filter((p) => ruleMisses([{ ...r, scope: { kind: "all" } }], ctx.factsOf(p.id), { siteId: "", nodeIds: [], date: today }).length > 0) : [];
    return { ruleId: r.id, label: describeRule(r, ctx.names), mode: r.mode, missing: personal ? missing.length : null, names: missing.slice(0, NAMES).map((p) => p.name) };
  });
  const list = (ids: Set<string>) => ({ count: ids.size, names: [...ids].map((id) => names.get(id)!).sort().slice(0, NAMES) });
  return {
    nextNumber: draftRow.number,
    changes: diffRules(before, after, ctx.names),
    days: PREVIEW_DAYS,
    assignedBlocked: assignedBlocked.slice(0, 50),
    assignedBlockedCount: assignedBlocked.length,
    assignedWarnedCount,
    openShifts: open.length,
    peopleKeptOff: list(keptOff),
    peopleLetIn: list(letIn),
    perRule,
    activePeople: people.length,
  };
}
