/**
 * Table import (ADM1): plans, then applies, the Scribes and future Shifts from a CSV file,
 * Excel workbook or Google Sheet. planImport never writes; applyWrites writes exactly what the plan says.
 *
 * Rules: existing values are never overwritten (only blanks are filled), nothing is deleted,
 * a Shift Roster already has (same Provider and start) is left alone, and a Shift whose
 * Scribe Roster doesn't know is skipped, so import Scribes first.
 */
import { and, eq, gte, inArray, ne } from "drizzle-orm";
import {
  addDays,
  expiryFor,
  nameTokensKey,
  personKey,
  zonedTimeToUtc,
  zonedParts,
  type TableImportInput as RawInput,
  type ImportAction,
  type ImportPlan,
  type ImportPlanRow,
} from "@scribe-ops/shared";
import { TableImportInput as Input } from "@scribe-ops/shared";
import type { BatchItem } from "drizzle-orm/batch";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { matchName, readEmployees, readShifts } from "./read";
import { orgZone } from "../org-zone";
import { emailsInOtherCompanies } from "../company/email";

const { scribes, sites, providers, providerSites, siteTrainings, shifts, requirementTypes, scribeRequirements } = schema;

type Parsed = ReturnType<typeof Input.parse> & { timezone: string };

interface SiteRef { id: string; name: string; timezone: string; isNew?: boolean }
interface ProviderRef { id: string; name: string; isNew?: boolean }

/** Writes collected while planning, run only by applyImport. */
interface Writes {
  sites: (typeof sites.$inferInsert)[];
  providers: (typeof providers.$inferInsert)[];
  providerSites: { providerId: string; siteId: string }[];
  scribes: (typeof scribes.$inferInsert)[];
  scribeUpdates: { id: string; set: Partial<typeof scribes.$inferInsert> }[];
  trainings: { scribeId: string; siteId: string }[];
  shifts: (typeof shifts.$inferInsert)[];
  /** Credential dates from the staff list (docs/adr/0058): counted as on file, like a manager's entry. */
  credentials: (typeof scribeRequirements.$inferInsert)[];
}

export interface PlanResult {
  plan: ImportPlan;
  writes: Writes;
}

const emptyCounts = (): ImportPlan["counts"] => ({ create: 0, update: 0, same: 0, skip: 0, problem: 0, newSites: 0, newProviders: 0 });

function finish(kind: Parsed["kind"], dryRun: boolean, rows: ImportPlanRow[], newSites: SiteRef[], newProviders: ProviderRef[]): ImportPlan {
  const counts = emptyCounts();
  for (const r of rows) counts[r.action]++;
  counts.newSites = newSites.length;
  counts.newProviders = newProviders.length;
  rows.sort((a, b) => a.row - b.row);
  return { kind, dryRun, counts, rows, newSites: newSites.map((s) => s.name), newProviders: newProviders.map((p) => p.name) };
}

/** Resolves Site names, creating (in the plan) the ones Roster lacks when allowed. */
function siteResolver(orgId: string, existing: SiteRef[], input: Parsed, writes: Writes, created: SiteRef[]) {
  return (name: string): SiteRef | null => {
    const hit = matchName(name, [...existing, ...created]);
    if (hit) return hit;
    if (!input.createMissing) return null;
    const ref: SiteRef = { id: newId("site"), name: name.trim(), timezone: input.timezone, isNew: true };
    created.push(ref);
    writes.sites.push({ id: ref.id, orgId, name: ref.name, timezone: ref.timezone });
    return ref;
  };
}

export async function planImport(d: DB, orgId: string, raw: RawInput, today: string): Promise<PlanResult> {
  const parsed = Input.parse(raw);
  // New Sites take the zone picked on the import page, or the company's (docs/adr/0068).
  const input: Parsed = { ...parsed, timezone: parsed.timezone ?? (await orgZone(d, orgId)) };
  const writes: Writes = { sites: [], providers: [], providerSites: [], scribes: [], scribeUpdates: [], trainings: [], shifts: [], credentials: [] };
  const siteRows = await d.select({ id: sites.id, name: sites.name, timezone: sites.timezone }).from(sites).where(eq(sites.orgId, orgId));
  const newSites: SiteRef[] = [];
  const resolveSite = siteResolver(orgId, siteRows, input, writes, newSites);
  const scribeRows = await d
    .select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail, personalEmail: scribes.personalEmail, phone: scribes.phone, startDate: scribes.startDate })
    .from(scribes)
    .where(eq(scribes.orgId, orgId));
  const byEmail = new Map<string, (typeof scribeRows)[number]>();
  for (const s of scribeRows) {
    byEmail.set(s.workEmail.toLowerCase(), s);
    if (s.personalEmail) byEmail.set(s.personalEmail.toLowerCase(), s);
  }
  const findScribe = (email: string | null, name: string | null) =>
    (email ? byEmail.get(email) : undefined) ?? (name ? matchName(name, scribeRows) : null) ?? null;

  if (input.kind === "employees") {
    const read = readEmployees(input.rows, input.mapping);
    const rows: ImportPlanRow[] = read.problems.map((p) => ({ ...p, action: "problem" as const }));
    const trained = scribeRows.length
      ? await d.select().from(siteTrainings).where(inArray(siteTrainings.scribeId, scribeRows.map((s) => s.id)))
      : [];
    // One email, one company (docs/adr/0067): the file's new emails can't be in this company or another.
    const fileEmails = [...new Set(read.rows.map((r) => r.email).filter((e): e is string => !!e && !byEmail.has(e)))];
    const takenEmails = new Set<string>();
    for (let i = 0; i < fileEmails.length; i += 90) {
      const found = await d.select({ e: scribes.workEmail }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.workEmail, fileEmails.slice(i, i + 90))));
      for (const f of found) takenEmails.add(f.e.toLowerCase());
    }
    for (const e of await emailsInOtherCompanies(d, orgId, fileEmails)) takenEmails.add(e);
    // Credential columns (docs/adr/0058): a later date than Roster's replaces it; an earlier one is left alone.
    const types = new Map((await d.select().from(requirementTypes).where(eq(requirementTypes.orgId, orgId))).map((t) => [t.id, t]));
    const haveCreds = new Map<string, { completedOn: string | null; expiresOn: string | null }>();
    if (read.rows.some((r) => r.credentials.length) && scribeRows.length) {
      for (const h of await d.select().from(scribeRequirements).where(eq(scribeRequirements.orgId, orgId))) haveCreds.set(`${h.scribeId}|${h.typeId}`, h);
    }
    const credentialsFor = (scribeId: string, r: (typeof read.rows)[number]) => {
      const added: string[] = [];
      const unreadable: string[] = [];
      for (const c of r.credentials) {
        const t = types.get(c.typeId);
        if (!t) continue;
        if (c.unreadable) {
          unreadable.push(`${t.name} "${c.unreadable}"`);
          continue;
        }
        const expiresOn = c.expiresOn ?? expiryFor(c.completedOn, t.renewalMonths);
        const had = haveCreds.get(`${scribeId}|${t.id}`);
        const newer = !had || (c.completedOn ?? "") > (had.completedOn ?? "") || (!c.completedOn && (expiresOn ?? "") > (had.expiresOn ?? ""));
        if (!newer) continue;
        writes.credentials.push({ id: newId("srq"), orgId, scribeId, typeId: t.id, completedOn: c.completedOn, expiresOn, updatedAt: nowIso(), source: "import" });
        added.push(t.name);
      }
      return { added, unreadable };
    };
    const credNote = (x: { added: string[]; unreadable: string[] }) =>
      [x.added.length ? `${x.added.join(", ")} dates` : null, x.unreadable.length ? `dates Roster couldn't read left out: ${x.unreadable.join(", ")}` : null];
    const seen = new Set<string>();
    for (const r of read.rows) {
      const dupKey = r.email ?? `name:${personKey(r.name)}`;
      if (seen.has(dupKey)) {
        rows.push({ row: r.row, action: "skip", label: r.name, detail: "Listed twice in the file" });
        continue;
      }
      seen.add(dupKey);
      const siteRefs = r.sites.map((s) => ({ name: s, ref: resolveSite(s) }));
      const unknownSites = siteRefs.filter((s) => !s.ref).map((s) => s.name);
      const match = findScribe(r.email, r.email ? null : r.name);
      if (match) {
        const set: Partial<typeof scribes.$inferInsert> = {};
        const changed: string[] = [];
        if (!match.phone && r.phone) (set.phone = r.phone), changed.push("phone");
        if (!match.startDate && r.startDate) (set.startDate = r.startDate), changed.push("start date");
        const newTrainings = siteRefs
          .map((s) => s.ref)
          .filter((s): s is SiteRef => !!s)
          .filter((s) => !trained.some((t) => t.scribeId === match.id && t.siteId === s.id) && !writes.trainings.some((t) => t.scribeId === match.id && t.siteId === s.id));
        for (const s of newTrainings) writes.trainings.push({ scribeId: match.id, siteId: s.id });
        if (newTrainings.length) changed.push(`trained at ${newTrainings.map((s) => s.name).join(", ")}`);
        if (Object.keys(set).length) writes.scribeUpdates.push({ id: match.id, set });
        const creds = credentialsFor(match.id, r);
        if (creds.added.length) changed.push(`${creds.added.join(", ")} dates`);
        const leftOut = [unknownSites.length ? `unknown sites left out: ${unknownSites.join(", ")}` : null, creds.unreadable.length ? `dates Roster couldn't read left out: ${creds.unreadable.join(", ")}` : null].filter(Boolean);
        const skipped = leftOut.length ? ` (${leftOut.join("; ")})` : "";
        rows.push(
          changed.length
            ? { row: r.row, action: "update", label: match.name, detail: `Adds ${changed.join(", ")}${skipped}` }
            : { row: r.row, action: "same", label: match.name, detail: `Already in Roster${skipped}` },
        );
        continue;
      }
      if (!r.email) {
        rows.push({ row: r.row, action: "problem", label: r.name, detail: "No work email, so Roster can't add them. Add an email column or add them by hand." });
        continue;
      }
      if (takenEmails.has(r.email)) {
        rows.push({ row: r.row, action: "problem", label: r.name, detail: `Roster can't use ${r.email}: it is already taken` });
        continue;
      }
      const id = newId("scr");
      writes.scribes.push({ id, orgId, name: r.name, workEmail: r.email, phone: r.phone, startDate: r.startDate, active: true });
      for (const s of siteRefs) if (s.ref) writes.trainings.push({ scribeId: id, siteId: s.ref.id });
      const where = siteRefs.filter((s) => s.ref).map((s) => s.ref!.name);
      const creds = credentialsFor(id, r);
      rows.push({
        row: r.row,
        action: "create",
        label: r.name,
        detail: [r.email, where.length ? `trained at ${where.join(", ")}` : null, unknownSites.length ? `unknown sites left out: ${unknownSites.join(", ")}` : null, ...credNote(creds)].filter(Boolean).join(" · "),
      });
    }
    return { plan: finish("employees", input.dryRun, rows, newSites, []), writes };
  }

  // ---- Shifts ----
  const from = input.from ?? today;
  const read = readShifts(input.rows, input.mapping);
  const rows: ImportPlanRow[] = read.problems.map((p) => ({ ...p, action: "problem" as const }));
  const providerRows: ProviderRef[] = await d.select({ id: providers.id, name: providers.name }).from(providers).where(eq(providers.orgId, orgId));
  const links = providerRows.length ? await d.select().from(providerSites).where(inArray(providerSites.providerId, providerRows.map((p) => p.id))) : [];
  const newProviders: ProviderRef[] = [];
  const resolveProvider = (name: string): ProviderRef | null => {
    const hit = matchName(name, [...providerRows, ...newProviders]);
    if (hit) return hit;
    if (!input.createMissing) return null;
    const ref: ProviderRef = { id: newId("prv"), name: name.trim(), isNew: true };
    newProviders.push(ref);
    writes.providers.push({ id: ref.id, orgId, name: ref.name });
    return ref;
  };
  // Existing Shifts from the day before `from`, to spot ones Roster already has.
  const existing = await d
    .select({ providerId: shifts.providerId, startsAt: shifts.startsAt, scribeId: shifts.scribeId })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString()), ne(shifts.status, "cancelled")));
  const existingKey = new Map(existing.map((s) => [`${s.providerId}|${s.startsAt}`, s.scribeId]));
  const scribeName = new Map(scribeRows.map((s) => [s.id, s.name]));
  const now = nowIso();

  for (const r of read.rows) {
    const label = [r.provider, r.site, `${r.date} ${r.start}-${r.end}`, r.employee ?? "Open"].filter(Boolean).join(" · ");
    if (r.date < from) {
      rows.push({ row: r.row, action: "skip", label, detail: `Before ${from}` });
      continue;
    }
    const provider = resolveProvider(r.provider);
    if (!provider) {
      rows.push({ row: r.row, action: "skip", label, detail: `Provider "${r.provider}" isn't in Roster` });
      continue;
    }
    let site: SiteRef | null = r.site ? resolveSite(r.site) : null;
    if (!site && !r.site) {
      // No Site column: use the Provider's only Site, if they have exactly one.
      const theirs = links.filter((l) => l.providerId === provider.id).map((l) => siteRows.find((s) => s.id === l.siteId)).filter((s): s is SiteRef => !!s);
      site = theirs.length === 1 ? theirs[0]! : null;
    }
    if (!site) {
      rows.push({ row: r.row, action: "skip", label, detail: r.site ? `Site "${r.site}" isn't in Roster` : "No site, and the provider works at more than one" });
      continue;
    }
    let scribeId: string | null = null;
    if (r.employee || r.employeeEmail) {
      const s = findScribe(r.employeeEmail, r.employee);
      if (!s) {
        const same = r.employee ? scribeRows.filter((x) => nameTokensKey(x.name) === nameTokensKey(r.employee!)) : [];
        rows.push({
          row: r.row,
          action: "problem",
          label,
          detail:
            same.length > 1
              ? `"${r.employee}" matches ${same.length} scribes in Roster. Add a scribe email column, or fix the duplicate.`
              : `Scribe "${r.employee ?? r.employeeEmail}" isn't in Roster. Import scribes first.`,
        });
        continue;
      }
      scribeId = s.id;
    }
    const startsAt = zonedTimeToUtc(r.date, r.start, site.timezone);
    let endsAt = zonedTimeToUtc(r.date, r.end, site.timezone);
    // An end at or before the start runs past midnight.
    if (endsAt <= startsAt) endsAt = zonedTimeToUtc(addDays(r.date, 1), r.end, site.timezone);
    const key = `${provider.id}|${startsAt}`;
    if (existingKey.has(key)) {
      const had = existingKey.get(key) ?? null;
      rows.push(
        had === scribeId
          ? { row: r.row, action: "same", label, detail: "Already in Roster" }
          : { row: r.row, action: "skip", label, detail: `Roster already has this shift with ${had ? scribeName.get(had) ?? "another scribe" : "no scribe"}; left as is` },
      );
      continue;
    }
    existingKey.set(key, scribeId);
    if (!links.some((l) => l.providerId === provider.id && l.siteId === site.id) && !writes.providerSites.some((l) => l.providerId === provider.id && l.siteId === site.id)) {
      writes.providerSites.push({ providerId: provider.id, siteId: site.id });
    }
    writes.shifts.push({
      id: newId("shf"),
      orgId,
      providerId: provider.id,
      siteId: site.id,
      scribeId,
      startsAt,
      endsAt,
      status: scribeId ? "assigned" : "open",
      openedAt: scribeId ? null : now,
    });
    rows.push({ row: r.row, action: "create", label, detail: provider.isNew || site.isNew ? "Adds a new provider or site too" : undefined });
  }
  return { plan: finish("shifts", input.dryRun, rows, newSites, newProviders), writes };
}

/** Runs the plan's writes in D1 batches. Returns the entity kinds touched, for live sync. */
export async function applyWrites(d: DB, w: Writes): Promise<Set<"site" | "provider" | "scribe" | "site_training" | "shift" | "credential">> {
  const stmts: BatchItem<"sqlite">[] = [];
  const touched = new Set<"site" | "provider" | "scribe" | "site_training" | "shift" | "credential">();
  for (const s of w.sites) stmts.push(d.insert(sites).values(s)), touched.add("site");
  for (const p of w.providers) stmts.push(d.insert(providers).values(p)), touched.add("provider");
  for (const l of w.providerSites) stmts.push(d.insert(providerSites).values(l).onConflictDoNothing()), touched.add("provider");
  for (const s of w.scribes) stmts.push(d.insert(scribes).values(s)), touched.add("scribe");
  for (const u of w.scribeUpdates) stmts.push(d.update(scribes).set(u.set).where(eq(scribes.id, u.id))), touched.add("scribe");
  for (const t of w.trainings) stmts.push(d.insert(siteTrainings).values(t).onConflictDoNothing()), touched.add("site_training");
  for (const s of w.shifts) stmts.push(d.insert(shifts).values(s)), touched.add("shift");
  for (const c of w.credentials) {
    const { id: _id, orgId: _o, scribeId: _s, typeId: _t, ...set } = c;
    // An import replaces the date, so a document from an older approved upload no longer matches it.
    stmts.push(d.insert(scribeRequirements).values(c).onConflictDoUpdate({ target: [scribeRequirements.scribeId, scribeRequirements.typeId], set: { ...set, r2Key: null, fileName: null, contentType: null, sizeBytes: null } }));
    touched.add("credential");
  }
  // Parents first (statement order above), in chunks D1 accepts.
  for (let i = 0; i < stmts.length; i += 50) {
    const chunk = stmts.slice(i, i + 50);
    if (chunk.length) await d.batch(chunk as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }
  return touched;
}

/** Today's date in a time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return zonedParts(now, timeZone).date;
}

export type { ImportAction };
