/**
 * Owned by the "Sheet sync" thread. Google Sheet sources for the Provider directory and the Scribe roster.
 * Admin only. Flow: inspect a link -> pick a tab and header row -> map columns -> save the source ->
 * preview -> apply the chosen changes. Nothing reaches the directories without an apply.
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq, inArray } from "drizzle-orm";
import {
  SheetApplyInput,
  SheetHeadersInput,
  SheetInspectInput,
  SheetSourceInput,
  SheetTarget,
  mappingProblems,
  parseSpreadsheetLink,
  spreadsheetUrl,
  type SheetApplyResult,
  type SheetFlags,
  type SheetHeadersResult,
  type SheetInspectResult,
  type SheetMapping,
  type SheetSource,
} from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { AppEnv } from "../env";
import { emitLive } from "../live/hub";
import { MappingError, diffSheet, type DiffResult, type ExistingPerson } from "../sheets/diff";
import { getSpreadsheet, getTabValues } from "../sheets/google";

const { sheetSources, sheetLinks, providers, providerSites, scribes, siteTrainings, sites } = schema;
type SourceRow = typeof sheetSources.$inferSelect;

function parseTarget(c: Context<AppEnv>): SheetTarget {
  return SheetTarget.parse(c.req.param("target"));
}

async function getSource(d: DB, orgId: string, target: SheetTarget): Promise<SourceRow | undefined> {
  return d.select().from(sheetSources).where(and(eq(sheetSources.orgId, orgId), eq(sheetSources.target, target))).get();
}

async function toSource(d: DB, row: SourceRow): Promise<SheetSource> {
  const missing = await d
    .select({ id: sheetLinks.entityId })
    .from(sheetLinks)
    .where(and(eq(sheetLinks.sourceId, row.id), eq(sheetLinks.inSheet, false)));
  return {
    id: row.id,
    target: row.target,
    spreadsheetId: row.spreadsheetId,
    spreadsheetTitle: row.spreadsheetTitle,
    sheetId: row.sheetId,
    sheetTitle: row.sheetTitle,
    headerRow: row.headerRow,
    mapping: row.mapping as SheetMapping,
    url: spreadsheetUrl(row.spreadsheetId, row.sheetId),
    lastAppliedAt: row.lastAppliedAt,
    lastResult: (row.lastResult as SheetApplyResult | null) ?? null,
    notInSheetCount: missing.length,
  };
}

async function loadPeople(d: DB, orgId: string, target: SheetTarget): Promise<ExistingPerson[]> {
  if (target === "providers") {
    const rows = await d.select().from(providers).where(eq(providers.orgId, orgId));
    const links = rows.length ? await d.select().from(providerSites).where(inArray(providerSites.providerId, rows.map((r) => r.id))) : [];
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email,
      fields: { email: p.email, phone: p.phone, specialty: p.specialty },
      siteIds: links.filter((l) => l.providerId === p.id).map((l) => l.siteId),
    }));
  }
  const rows = await d.select().from(scribes).where(eq(scribes.orgId, orgId));
  const trainings = rows.length ? await d.select().from(siteTrainings).where(inArray(siteTrainings.scribeId, rows.map((r) => r.id))) : [];
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    email: s.workEmail,
    fields: {
      workEmail: s.workEmail,
      personalEmail: s.personalEmail,
      phone: s.phone,
      startDate: s.startDate,
      lastDayAvailable: s.lastDayAvailable,
    },
    siteIds: trainings.filter((t) => t.scribeId === s.id).map((t) => t.siteId),
  }));
}

async function buildDiff(c: Context<AppEnv>, d: DB, source: SourceRow): Promise<DiffResult & { spreadsheetTitle: string; sheetTitle: string }> {
  const orgId = c.var.user.orgId;
  const tab = await getTabValues(c.env, orgId, source.spreadsheetId, source.sheetId);
  const [people, links, siteRows] = await Promise.all([
    loadPeople(d, orgId, source.target),
    d.select({ entityId: sheetLinks.entityId, matchKey: sheetLinks.matchKey }).from(sheetLinks).where(eq(sheetLinks.sourceId, source.id)),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
  ]);
  try {
    const result = diffSheet({
      target: source.target,
      sheetTitle: tab.title,
      headerRow: source.headerRow,
      values: tab.values,
      mapping: source.mapping as SheetMapping,
      people,
      links,
      sites: siteRows,
    });
    return { ...result, spreadsheetTitle: tab.spreadsheetTitle, sheetTitle: tab.title };
  } catch (err) {
    if (err instanceof MappingError) {
      throw new HTTPException(422, { res: Response.json({ error: "sheet_columns_missing", columns: err.missingColumns }, { status: 422 }) });
    }
    throw err;
  }
}

function live(c: Context<AppEnv>, entity: "sheet_source" | "provider" | "scribe" | "site_training", id: string, op: "create" | "update" | "delete") {
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
}

export const sheetRoutes = new Hono<AppEnv>()
  .get("/sources", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const rows = await d.select().from(sheetSources).where(eq(sheetSources.orgId, c.var.user.orgId));
    return c.json(await Promise.all(rows.map((r) => toSource(d, r))));
  })

  /** Ids flagged "Not in Sheet", for badges in the directories. */
  .get("/flags", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const rows = await d
      .select({ target: sheetSources.target, entityId: sheetLinks.entityId })
      .from(sheetLinks)
      .innerJoin(sheetSources, eq(sheetSources.id, sheetLinks.sourceId))
      .where(and(eq(sheetLinks.orgId, c.var.user.orgId), eq(sheetLinks.inSheet, false)));
    const out: SheetFlags = { providers: [], scribes: [] };
    for (const r of rows) out[r.target].push(r.entityId);
    return c.json(out);
  })

  /** Reads a pasted link: the spreadsheet's title and its tabs. */
  .post("/inspect", requireAdmin(), async (c) => {
    const { link } = SheetInspectInput.parse(await c.req.json());
    const parsed = parseSpreadsheetLink(link);
    if (!parsed) return c.json({ error: "sheet_link_invalid" }, 400);
    const meta = await getSpreadsheet(c.env, c.var.user.orgId, parsed.spreadsheetId);
    const body: SheetInspectResult = {
      ...meta,
      linkedSheetId: parsed.sheetId != null && meta.tabs.some((t) => t.sheetId === parsed.sheetId) ? parsed.sheetId : null,
    };
    return c.json(body);
  })

  /** Column headers of a tab, with one example value each, for the mapping step. Nothing is stored. */
  .post("/headers", requireAdmin(), async (c) => {
    const input = SheetHeadersInput.parse(await c.req.json());
    const tab = await getTabValues(c.env, c.var.user.orgId, input.spreadsheetId, input.sheetId);
    const header = (tab.values[input.headerRow - 1] ?? []).map((h) => h.trim());
    const headers = header.filter((h, i) => h && header.indexOf(h) === i);
    const examples: Record<string, string> = {};
    const data = tab.values.slice(input.headerRow);
    for (const h of headers) {
      const i = header.indexOf(h);
      const v = data.find((r) => (r[i] ?? "").trim())?.[i]?.trim();
      if (v) examples[h] = v.length > 40 ? `${v.slice(0, 40)}…` : v;
    }
    const body: SheetHeadersResult = { headers, examples, dataRows: data.filter((r) => r.some((v) => v.trim())).length };
    return c.json(body);
  })

  /** Connects (or re-maps) the Sheet for a directory. */
  .put("/sources/:target", requireAdmin(), async (c) => {
    const target = parseTarget(c);
    const input = SheetSourceInput.parse(await c.req.json());
    const mapping = input.mapping as SheetMapping;
    const problems = mappingProblems(target, mapping);
    if (problems.length) return c.json({ error: "sheet_mapping_invalid", problems }, 400);
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const tab = await getTabValues(c.env, orgId, input.spreadsheetId, input.sheetId);
    const header = (tab.values[input.headerRow - 1] ?? []).map((h) => h.trim());
    const missing = Object.values(mapping).filter((h) => !header.includes(h!));
    if (missing.length) return c.json({ error: "sheet_columns_missing", columns: missing }, 422);

    const existing = await getSource(d, orgId, target);
    const values = {
      spreadsheetId: input.spreadsheetId,
      spreadsheetTitle: tab.spreadsheetTitle,
      sheetId: input.sheetId,
      sheetTitle: tab.title,
      headerRow: input.headerRow,
      mapping: mapping as Record<string, string>,
    };
    let id: string;
    if (existing) {
      id = existing.id;
      await d.update(sheetSources).set(values).where(eq(sheetSources.id, id));
      // A different spreadsheet or tab is a different list: earlier links would flag everyone.
      if (existing.spreadsheetId !== input.spreadsheetId || existing.sheetId !== input.sheetId) {
        await d.delete(sheetLinks).where(eq(sheetLinks.sourceId, id));
        await d.update(sheetSources).set({ lastAppliedAt: null, lastAppliedBy: null, lastResult: null }).where(eq(sheetSources.id, id));
      }
    } else {
      id = newId("shs");
      await d.insert(sheetSources).values({ id, orgId, target, ...values });
    }
    live(c, "sheet_source", id, existing ? "update" : "create");
    // Flags may have been cleared.
    live(c, target === "providers" ? "provider" : "scribe", id, "update");
    return c.json(await toSource(d, (await getSource(d, orgId, target))!));
  })

  /** Disconnects the Sheet. People stay; their Not in Sheet flags go. */
  .delete("/sources/:target", requireAdmin(), async (c) => {
    const target = parseTarget(c);
    const d = db(c.env.DB);
    const source = await getSource(d, c.var.user.orgId, target);
    if (!source) return c.json({ error: "not_found" }, 404);
    await d.delete(sheetLinks).where(eq(sheetLinks.sourceId, source.id));
    await d.delete(sheetSources).where(eq(sheetSources.id, source.id));
    live(c, "sheet_source", source.id, "delete");
    live(c, target === "providers" ? "provider" : "scribe", source.id, "update");
    return c.body(null, 204);
  })

  /** Sheet Preview: what applying would change. Changes nothing. */
  .post("/sources/:target/preview", requireAdmin(), async (c) => {
    const target = parseTarget(c);
    const d = db(c.env.DB);
    const source = await getSource(d, c.var.user.orgId, target);
    if (!source) return c.json({ error: "not_found" }, 404);
    const { preview } = await buildDiff(c, d, source);
    return c.json(preview);
  })

  /**
   * Applies the previewed changes whose keys are given. The Sheet is read again; a change whose row
   * or values moved since the preview gets a new key and is skipped rather than applied unseen.
   * Every matched row is linked, and linked people missing from the Sheet are flagged Not in Sheet.
   */
  .post("/sources/:target/apply", requireAdmin(), async (c) => {
    const target = parseTarget(c);
    const { keys } = SheetApplyInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const source = await getSource(d, orgId, target);
    if (!source) return c.json({ error: "not_found" }, 404);
    const diff = await buildDiff(c, d, source);
    const wanted = new Set(keys);
    const now = nowIso();
    const today = now.slice(0, 10);
    let created = 0;
    let updated = 0;
    const applied = new Set<string>();
    // Links to write: entity -> matchKey. Unchanged matched rows are linked too.
    const seen = new Map<string, string>();

    // Work emails are unique across the whole database (scribes_work_email_uq).
    const takenEmails =
      target === "scribes"
        ? new Set(
            (await d.select({ e: scribes.workEmail }).from(scribes).where(inArray(scribes.workEmail, diff.rows.flatMap((r) => (r.values.workEmail ? [r.values.workEmail] : [])))))
              .map((r) => r.e),
          )
        : new Set<string>();

    for (const row of diff.rows) {
      const change = row.change;
      if (!change) {
        if (row.entityId) seen.set(row.entityId, row.matchKey);
        continue;
      }
      if (!wanted.has(change.key) || change.problems.length) {
        if (row.entityId) seen.set(row.entityId, row.matchKey);
        continue;
      }
      applied.add(change.key);
      const v = row.values;
      if (target === "providers") {
        const set = {
          name: v.name,
          ...(v.email !== undefined && { email: v.email }),
          ...(v.phone !== undefined && { phone: v.phone }),
          ...(v.specialty !== undefined && { specialty: v.specialty }),
        };
        let id = row.entityId;
        if (id) {
          await d.update(providers).set(set).where(and(eq(providers.id, id), eq(providers.orgId, orgId)));
          updated++;
        } else {
          id = newId("prv");
          await d.insert(providers).values({ id, orgId, ...set });
          created++;
        }
        if (v.siteIds) {
          await d.delete(providerSites).where(eq(providerSites.providerId, id));
          if (v.siteIds.length) await d.insert(providerSites).values(v.siteIds.map((siteId) => ({ providerId: id!, siteId })));
        }
        seen.set(id, row.matchKey);
      } else {
        const set = {
          name: v.name,
          ...(v.workEmail !== undefined && { workEmail: v.workEmail }),
          ...(v.personalEmail !== undefined && { personalEmail: v.personalEmail }),
          ...(v.phone !== undefined && { phone: v.phone }),
          ...(v.startDate !== undefined && { startDate: v.startDate }),
          // Same rule as an Admin editing the LDA by hand: it counts as confirmed.
          ...(v.lastDayAvailable !== undefined && { lastDayAvailable: v.lastDayAvailable, ldaConfirmedAt: now }),
        };
        let id = row.entityId;
        if (id) {
          const person = (await d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get())!;
          if (set.workEmail && set.workEmail !== person.workEmail && takenEmails.has(set.workEmail)) {
            applied.delete(change.key);
            seen.set(id, row.matchKey);
            continue;
          }
          if (person.lastDayAvailable === (v.lastDayAvailable ?? person.lastDayAvailable)) delete (set as { ldaConfirmedAt?: string }).ldaConfirmedAt;
          await d.update(scribes).set(set).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId)));
          updated++;
        } else {
          if (takenEmails.has(v.workEmail!)) {
            applied.delete(change.key);
            continue;
          }
          id = newId("scr");
          await d.insert(scribes).values({ id, orgId, ...set, workEmail: v.workEmail! });
          takenEmails.add(v.workEmail!);
          created++;
        }
        if (v.siteIds) {
          const existing = await d.select().from(siteTrainings).where(eq(siteTrainings.scribeId, id));
          const keep = new Set(v.siteIds);
          const remove = existing.filter((t) => !keep.has(t.siteId)).map((t) => t.siteId);
          const add = v.siteIds.filter((s) => !existing.some((t) => t.siteId === s));
          if (remove.length) await d.delete(siteTrainings).where(and(eq(siteTrainings.scribeId, id), inArray(siteTrainings.siteId, remove)));
          if (add.length) await d.insert(siteTrainings).values(add.map((siteId) => ({ scribeId: id!, siteId, trainedOn: today })));
        }
        seen.set(id, row.matchKey);
      }
    }

    // Links: everyone matched now is in the Sheet; earlier links not seen are Not in Sheet.
    const missingIds = diff.preview.notInSheet.map((m) => m.entityId);
    for (const [entityId, matchKey] of seen) {
      await d
        .insert(sheetLinks)
        .values({ sourceId: source.id, orgId, entityId, matchKey, inSheet: true, lastSeenAt: now })
        .onConflictDoUpdate({ target: [sheetLinks.sourceId, sheetLinks.entityId], set: { matchKey, inSheet: true, lastSeenAt: now } });
    }
    if (missingIds.length) {
      await d.update(sheetLinks).set({ inSheet: false }).where(and(eq(sheetLinks.sourceId, source.id), inArray(sheetLinks.entityId, missingIds)));
    }

    const result: SheetApplyResult = {
      created,
      updated,
      skipped: keys.filter((k) => !applied.has(k)).length,
      notInSheet: missingIds.length,
      at: now,
    };
    await d
      .update(sheetSources)
      .set({ lastAppliedAt: now, lastAppliedBy: c.var.user.userId, lastResult: result as unknown as Record<string, unknown>, sheetTitle: diff.sheetTitle, spreadsheetTitle: diff.spreadsheetTitle })
      .where(eq(sheetSources.id, source.id));

    live(c, "sheet_source", source.id, "update");
    live(c, target === "providers" ? "provider" : "scribe", source.id, "update");
    if (target === "scribes") live(c, "site_training", source.id, "update");
    return c.json(result);
  });
