/**
 * Runs a Check over the org's connected spreadsheets and applies chosen changes.
 * Reading a tab costs one AI call the first time; afterwards the cached reading is reused until
 * the tab's title or header rows change.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { SheetApplyResult, SheetKind, SheetPreview, SheetSource, TabReading } from "@scribe-ops/shared";
import { spreadsheetUrl } from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import type { AiRunner } from "../assistant/extract";
import { buildPreview, type ExistingRecord, type PlanItem, type PreviewResult, type SiteRef, type TabInput } from "./diff";
import { getSpreadsheet, getTabsValues } from "./google";
import { aiReading, readingSignature, rulesReading, verifyReading } from "./reading";
import { emailsInOtherCompanies } from "../company/email";

const { sheetSources, sheetTabReadings, sheetLinks, sheetProvenance, sites, providers, providerSites, scribes, siteTrainings } = schema;
type SourceRow = typeof sheetSources.$inferSelect;
type StoredReading = Omit<TabReading, "excluded">;

/** Tabs read per spreadsheet; the rest are listed as skipped. */
export const MAX_TABS = 30;

export async function listSources(d: DB, orgId: string): Promise<SheetSource[]> {
  const rows = await d.select().from(sheetSources).where(eq(sheetSources.orgId, orgId));
  const readings = rows.length ? await d.select().from(sheetTabReadings).where(inArray(sheetTabReadings.sourceId, rows.map((r) => r.id))) : [];
  return rows
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((r) => ({
      id: r.id,
      spreadsheetId: r.spreadsheetId,
      title: r.title,
      url: spreadsheetUrl(r.spreadsheetId),
      excludedSheetIds: r.excludedSheetIds,
      tabs: readings
        .filter((x) => x.sourceId === r.id)
        .map((x) => ({ ...(x.reading as unknown as StoredReading), excluded: r.excludedSheetIds.includes(x.sheetId) }))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
      lastCheckedAt: r.lastCheckedAt,
      lastAppliedAt: r.lastAppliedAt,
    }));
}

async function loadExisting(d: DB, orgId: string): Promise<Record<SheetKind, ExistingRecord[]>> {
  const [siteRows, provRows, scrRows] = await Promise.all([
    d.select().from(sites).where(eq(sites.orgId, orgId)),
    d.select().from(providers).where(eq(providers.orgId, orgId)),
    d.select().from(scribes).where(eq(scribes.orgId, orgId)),
  ]);
  const [links, trainings] = await Promise.all([
    provRows.length ? d.select().from(providerSites).where(inArray(providerSites.providerId, provRows.map((p) => p.id))) : [],
    scrRows.length ? d.select().from(siteTrainings).where(inArray(siteTrainings.scribeId, scrRows.map((s) => s.id))) : [],
  ]);
  return {
    sites: siteRows.map((s) => ({ id: s.id, name: s.name, email: null, fields: { address: s.address }, siteIds: [] })),
    providers: provRows.map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email,
      fields: { email: p.email, phone: p.phone, specialty: p.specialty },
      siteIds: links.filter((l) => l.providerId === p.id).map((l) => l.siteId),
    })),
    scribes: scrRows.map((s) => ({
      id: s.id,
      name: s.name,
      email: s.workEmail,
      fields: { workEmail: s.workEmail, personalEmail: s.personalEmail, phone: s.phone, startDate: s.startDate, lastDayAvailable: s.lastDayAvailable },
      siteIds: trainings.filter((t) => t.scribeId === s.id).map((t) => t.siteId),
    })),
  };
}

/** Reads one source's tabs: cached readings where the header area is unchanged, else AI, else rules. */
async function readSource(env: Bindings, d: DB, source: SourceRow, ai: AiRunner | null, warnings: string[]): Promise<TabInput[]> {
  const meta = await getSpreadsheet(env, source.orgId, source.spreadsheetId);
  if (meta.title !== source.title) await d.update(sheetSources).set({ title: meta.title }).where(eq(sheetSources.id, source.id));
  const tabs = meta.tabs.slice(0, MAX_TABS);
  if (meta.tabs.length > MAX_TABS) warnings.push(`"${meta.title}" has ${meta.tabs.length} tabs; only the first ${MAX_TABS} were read.`);
  const wanted = tabs.filter((t) => !source.excludedSheetIds.includes(t.sheetId));
  const values = await getTabsValues(env, source.orgId, source.spreadsheetId, wanted.map((t) => t.title));
  const cached = await d.select().from(sheetTabReadings).where(eq(sheetTabReadings.sourceId, source.id));
  const out: TabInput[] = [];

  for (const [position, tab] of tabs.entries()) {
    const prior = cached.find((c) => c.sheetId === tab.sheetId);
    const priorReading = prior?.reading as unknown as StoredReading | undefined;
    if (source.excludedSheetIds.includes(tab.sheetId)) {
      const reading: TabReading = priorReading
        ? { ...priorReading, title: tab.title, position, excluded: true }
        : { sourceId: source.id, spreadsheetTitle: meta.title, sheetId: tab.sheetId, title: tab.title, position, kind: "other", headerRow: 1, columns: [], by: "rules", note: "Switched off", excluded: true, warnings: [] };
      out.push({ reading, spreadsheetId: source.spreadsheetId, values: [] });
      continue;
    }
    const tabValues = values[wanted.indexOf(tab)] ?? [];
    let stored: StoredReading | null = null;
    if (prior && priorReading && prior.signature === readingSignature(tab.title, tabValues, priorReading.headerRow)) {
      stored = { ...priorReading, spreadsheetTitle: meta.title, title: tab.title, position };
    } else {
      let draft;
      let by: "ai" | "rules" = "ai";
      try {
        if (!ai) throw new Error("no AI binding");
        draft = await aiReading(ai, tab.title, tabValues);
      } catch (e) {
        console.warn("sheet AI reading failed; using header rules", e);
        draft = rulesReading(tab.title, tabValues);
        by = "rules";
      }
      const v = verifyReading(draft, tabValues);
      stored = { sourceId: source.id, spreadsheetTitle: meta.title, sheetId: tab.sheetId, title: tab.title, position, by, ...v };
      const row = {
        sourceId: source.id,
        sheetId: tab.sheetId,
        orgId: source.orgId,
        signature: readingSignature(tab.title, tabValues, v.headerRow),
        reading: stored as unknown as Record<string, unknown>,
        readAt: nowIso(),
      };
      await d
        .insert(sheetTabReadings)
        .values(row)
        .onConflictDoUpdate({ target: [sheetTabReadings.sourceId, sheetTabReadings.sheetId], set: { signature: row.signature, reading: row.reading, readAt: row.readAt } });
    }
    out.push({ reading: { ...stored, excluded: false }, spreadsheetId: source.spreadsheetId, values: tabValues });
  }
  // Forget readings of tabs that no longer exist.
  const gone = cached.filter((c) => !tabs.some((t) => t.sheetId === c.sheetId)).map((c) => c.sheetId);
  if (gone.length) await d.delete(sheetTabReadings).where(and(eq(sheetTabReadings.sourceId, source.id), inArray(sheetTabReadings.sheetId, gone)));
  return out;
}

export async function runCheck(env: Bindings, orgId: string, ai: AiRunner | null): Promise<PreviewResult> {
  const d = db(env.DB);
  const rows = await d.select().from(sheetSources).where(eq(sheetSources.orgId, orgId));
  const warnings: string[] = [];
  const tabs: TabInput[] = [];
  for (const s of rows) tabs.push(...(await readSource(env, d, s, ai, warnings)));
  const now = nowIso();
  if (rows.length) await d.update(sheetSources).set({ lastCheckedAt: now }).where(eq(sheetSources.orgId, orgId));
  const [existing, links] = await Promise.all([loadExisting(d, orgId), d.select().from(sheetLinks).where(eq(sheetLinks.orgId, orgId))]);
  const result = buildPreview({ tabs, existing, links, checkedAt: now });
  result.preview.warnings.unshift(...warnings);
  return result;
}

/** Applies the plan items whose change keys were chosen, then refreshes links, flags and provenance. */
export async function applyPlan(env: Bindings, orgId: string, result: PreviewResult, keys: string[]): Promise<SheetApplyResult> {
  const d = db(env.DB);
  const wanted = new Set(keys);
  const now = nowIso();
  const today = now.slice(0, 10);
  let created = 0;
  let updated = 0;
  const applied = new Set<string>();
  const newSiteIds = new Map<string, string>();
  /** Items whose entity now matches the Sheet: unchanged, or applied. */
  const settled: (PlanItem & { entityId: string })[] = [];
  /** Items matched to an entity but left out of this apply: link them, no provenance. */
  const linkedOnly: (PlanItem & { entityId: string })[] = [];

  const scribeEmails = result.plan.flatMap((p) => (p.target === "scribes" && p.values.workEmail ? [p.values.workEmail] : []));
  const takenEmails = new Set(
    scribeEmails.length ? (await d.select({ e: scribes.workEmail }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.workEmail, scribeEmails)))).map((r) => r.e) : [],
  );
  // One email, one company (docs/adr/0067): another company's email is taken too.
  for (const e of await emailsInOtherCompanies(d, orgId, scribeEmails)) takenEmails.add(e);
  const resolveSites = (refs: SiteRef[] | undefined) =>
    refs?.flatMap((r) => ("id" in r ? [r.id] : newSiteIds.has(r.newKey) ? [newSiteIds.get(r.newKey)!] : []));

  for (const item of result.plan) {
    const v = item.values;
    if (!item.change) {
      if (item.entityId) settled.push({ ...item, entityId: item.entityId });
      continue;
    }
    if (!wanted.has(item.change.key) || item.change.problems.length) {
      if (item.entityId) linkedOnly.push({ ...item, entityId: item.entityId });
      continue;
    }
    let id = item.entityId;
    if (item.target === "sites") {
      const set = { name: v.name, ...(v.address !== undefined && { address: v.address }) };
      if (id) {
        await d.update(sites).set(set).where(and(eq(sites.id, id), eq(sites.orgId, orgId)));
        updated++;
      } else {
        id = newId("site");
        await d.insert(sites).values({ id, orgId, ...set });
        created++;
      }
      newSiteIds.set(item.matchKey, id);
    } else if (item.target === "providers") {
      const set = {
        name: v.name,
        ...(v.email !== undefined && { email: v.email }),
        ...(v.phone !== undefined && { phone: v.phone }),
        ...(v.specialty !== undefined && { specialty: v.specialty }),
      };
      if (id) {
        await d.update(providers).set(set).where(and(eq(providers.id, id), eq(providers.orgId, orgId)));
        updated++;
      } else {
        id = newId("prv");
        await d.insert(providers).values({ id, orgId, ...set });
        created++;
      }
      const siteIds = resolveSites(item.siteRefs);
      if (siteIds && item.change.changes.some((c) => c.field === "sites")) {
        await d.delete(providerSites).where(eq(providerSites.providerId, id));
        if (siteIds.length) await d.insert(providerSites).values(siteIds.map((siteId) => ({ providerId: id!, siteId })));
      }
    } else {
      const set: Partial<typeof scribes.$inferInsert> = {
        name: v.name,
        ...(v.workEmail !== undefined && { workEmail: v.workEmail }),
        ...(v.personalEmail !== undefined && { personalEmail: v.personalEmail }),
        ...(v.phone !== undefined && { phone: v.phone }),
        ...(v.startDate !== undefined && { startDate: v.startDate }),
      };
      // Same rule as an Admin entering the LDA by hand: a new LDA counts as confirmed.
      if (item.change.changes.some((c) => c.field === "lastDayAvailable")) Object.assign(set, { lastDayAvailable: v.lastDayAvailable, ldaConfirmedAt: now });
      if (id) {
        const cur = await d.select({ workEmail: scribes.workEmail }).from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();
        if (set.workEmail && set.workEmail !== cur?.workEmail && takenEmails.has(set.workEmail)) {
          linkedOnly.push({ ...item, entityId: id });
          continue;
        }
        await d.update(scribes).set(set).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId)));
        updated++;
      } else {
        if (!v.workEmail || takenEmails.has(v.workEmail)) continue;
        id = newId("scr");
        await d.insert(scribes).values({ id, orgId, ...set, name: v.name, workEmail: v.workEmail });
        takenEmails.add(v.workEmail);
        created++;
      }
      const siteIds = resolveSites(item.siteRefs);
      if (siteIds && item.change.changes.some((c) => c.field === "sites")) {
        const existing = await d.select().from(siteTrainings).where(eq(siteTrainings.scribeId, id));
        const keep = new Set(siteIds);
        const remove = existing.filter((t) => !keep.has(t.siteId)).map((t) => t.siteId);
        const add = siteIds.filter((s) => !existing.some((t) => t.siteId === s));
        if (remove.length) await d.delete(siteTrainings).where(and(eq(siteTrainings.scribeId, id), inArray(siteTrainings.siteId, remove)));
        if (add.length) await d.insert(siteTrainings).values(add.map((siteId) => ({ scribeId: id!, siteId, trainedOn: today })));
      }
    }
    applied.add(item.change.key);
    settled.push({ ...item, entityId: id });
  }

  // Links: every matched record is in the Sheet now.
  for (const item of [...settled, ...linkedOnly]) {
    for (const t of item.tabs) {
      await d
        .insert(sheetLinks)
        .values({ sourceId: t.sourceId, sheetId: t.sheetId, orgId, target: item.target, entityId: item.entityId, matchKey: item.matchKey, inSheet: true, lastSeenAt: now })
        .onConflictDoUpdate({
          target: [sheetLinks.sourceId, sheetLinks.sheetId, sheetLinks.target, sheetLinks.entityId],
          set: { matchKey: item.matchKey, inSheet: true, lastSeenAt: now },
        });
    }
  }
  for (const m of result.preview.notInSheet) {
    await d.update(sheetLinks).set({ inSheet: false }).where(and(eq(sheetLinks.orgId, orgId), eq(sheetLinks.target, m.target), eq(sheetLinks.entityId, m.entityId)));
  }

  // Provenance: the cell each settled field's value came from.
  const spreadsheetIds = new Map((await d.select().from(sheetSources).where(eq(sheetSources.orgId, orgId))).map((s) => [s.id, s.spreadsheetId]));
  for (const item of settled) {
    for (const [field, p] of Object.entries(item.provenance)) {
      if (!p) continue;
      const value = field === "name" ? item.values.name : field === "sites" ? (item.sitesLabel ?? "") : (item.values[field as keyof typeof item.values] ?? "");
      const row = {
        orgId,
        target: item.target,
        entityId: item.entityId,
        field,
        value: String(value),
        sourceId: p.sourceId,
        spreadsheetId: spreadsheetIds.get(p.sourceId) ?? "",
        spreadsheetTitle: p.spreadsheetTitle,
        sheetId: p.sheetId,
        sheetTitle: p.sheetTitle,
        cell: p.cell,
        appliedAt: now,
      };
      const { orgId: _o, target: _t, entityId: _e, field: _f, ...set } = row;
      await d.insert(sheetProvenance).values(row).onConflictDoUpdate({ target: [sheetProvenance.target, sheetProvenance.entityId, sheetProvenance.field], set });
    }
  }
  await d.update(sheetSources).set({ lastAppliedAt: now }).where(eq(sheetSources.orgId, orgId));

  return { created, updated, skipped: keys.filter((k) => !applied.has(k)).length, notInSheet: result.preview.notInSheet.length, at: now };
}

export type { SheetPreview };
