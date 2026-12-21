/**
 * Starter kits (readiness WS6, docs/adr/0066): a named set of words plus default lists. Applying a
 * kit never deletes anything and never publishes for the company:
 * - words, the Client and Division level names and the built-in role names change at once;
 * - credential types it lists are added when no type of that name is there yet;
 * - its training path is written as a draft (a path of that name already there is left alone);
 * - its shift rules are added to the shift rules draft.
 * Drafts are reviewed and published on Settings > Training steps and Settings > Shift rules, as
 * any other change there (docs/adr/0057, 0064). Parts the manager has no permission for are
 * skipped and named in the preview.
 */
import { and, eq, isNull } from "drizzle-orm";
import {
  STARTER_KIT_INFO,
  SHIFT_RULE_MODE_LABELS,
  TrainingStepInput,
  allowed,
  cap,
  kitWords,
  ruleIdFor,
  ruleKey,
  type KitPreview,
  type KitResult,
  type Permission,
  type ShiftRule,
  type StarterKit,
  type TrainingStep,
} from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";
import type { SessionUser } from "../env";
import { RoleError, listRoles, updateRole } from "../roles/service";
import { ensureStructure, patchLevel } from "../structure/service";
import { createPath, ensurePaths, saveDraft } from "../training-steps/service";
import { getRulesView, saveRulesDraft } from "../shift-rules/service";
import { getWords, resetOwnWords, saveOwnWords, setKit } from "./service";

type Part = "words" | "levels" | "roles" | "lists";
const NEEDS: Record<Part, Permission> = { words: "settings", levels: "structure", roles: "manage_roles", lists: "settings" };
const PART_NAME: Record<Part, string> = {
  words: "Words (needs Change settings)",
  levels: "Level names (needs Change the structure)",
  roles: "Role names (needs Manage roles)",
  lists: "Credentials, training and shift rules (needs Change settings)",
};
const can = (u: SessionUser, p: Part) => allowed(u, NEEDS[p]);

const norm = (s: string) => s.trim().toLowerCase();

async function credentialNames(d: DB, orgId: string): Promise<Map<string, string>> {
  // listRequirementTypes seeds Roster's starter list the first time, as Settings > Attendance does.
  // Loaded late: attendance/people reaches the live hub (see shift-rules/service.ts).
  const { listRequirementTypes } = await import("../attendance/people");
  const rows = await listRequirementTypes(d, orgId);
  return new Map(rows.map((r) => [norm(r.name), r.id]));
}

async function pathByName(d: DB, orgId: string, name: string): Promise<string | null> {
  await ensurePaths(d, orgId);
  const rows = await d
    .select({ id: schema.trainingPaths.id, name: schema.trainingPaths.name })
    .from(schema.trainingPaths)
    .where(and(eq(schema.trainingPaths.orgId, orgId), isNull(schema.trainingPaths.archivedAt)));
  return rows.find((r) => norm(r.name) === norm(name))?.id ?? null;
}

export async function previewKit(d: DB, u: SessionUser, kit: StarterKit): Promise<KitPreview> {
  const k = STARTER_KIT_INFO[kit];
  const now = await getWords(d, u.orgId);
  const next = kitWords(kit);
  const words: KitPreview["words"] = [];
  const both = (label: string, a: { one: string; many: string }, b: { one: string; many: string }) => {
    if (a.one !== b.one || a.many !== b.many) words.push({ label, from: `${cap(a.one)} / ${cap(a.many)}`, to: `${cap(b.one)} / ${cap(b.many)}` });
  };
  if (can(u, "words")) {
    both("People you schedule", now.worker, next.worker);
    both("Where they work", now.place, next.place);
    both("Who they work with", now.provider, next.provider);
  }
  if (can(u, "levels")) {
    both("Top level", now.client, next.client);
    both("Lowest level", now.division, next.division);
  }
  if (can(u, "roles")) {
    for (const r of ["account_manager", "senior_chief", "chief_scribe"] as const) {
      if (now.roles[r] !== next.roles[r]) words.push({ label: "Role", from: now.roles[r], to: next.roles[r] });
    }
  }
  const lists = can(u, "lists");
  const have = lists ? await credentialNames(d, u.orgId) : new Map<string, string>();
  const pathId = lists && k.path ? await pathByName(d, u.orgId, k.path.name) : null;
  const ruleText = (r: (typeof k.rules)[number]) =>
    `${r.kind === "credential" ? `Current ${k.credentials.find((c) => c.key === r.credential)?.name ?? "credential"}` : `Finished ${k.path?.name ?? "training"}`}: ${SHIFT_RULE_MODE_LABELS[r.mode].label.toLowerCase()}`;
  return {
    kit,
    words,
    addCredentials: lists ? k.credentials.filter((c) => !have.has(norm(c.name))).map((c) => c.name) : [],
    skipCredentials: lists ? k.credentials.filter((c) => have.has(norm(c.name))).map((c) => c.name) : [],
    path: lists && k.path ? { name: k.path.name, steps: k.path.steps.length, exists: !!pathId } : null,
    rules: lists ? k.rules.map(ruleText) : [],
    skipped: (["words", "levels", "roles", "lists"] as const).filter((p) => !can(u, p)).map((p) => PART_NAME[p]),
  };
}

export class KitError extends Error {}

export async function applyKit(d: DB, u: SessionUser, kit: StarterKit): Promise<KitResult> {
  const k = STARTER_KIT_INFO[kit];
  const orgId = u.orgId;

  if (can(u, "words")) {
    if (kit === "medical_scribes") await resetOwnWords(d, orgId);
    else await saveOwnWords(d, orgId, k.words);
    await setKit(d, orgId, kit);
  }

  if (can(u, "levels")) {
    const s = await ensureStructure(d, orgId);
    for (const anchor of ["client", "division"] as const) {
      const level = s.levels.find((l) => l.anchor === anchor);
      const want = k.levels[anchor];
      if (!level || (level.name === want.name && level.plural === want.plural)) continue;
      // Another level already using the name: leave this one as it is rather than fail the kit.
      if (s.levels.some((l) => l.id !== level.id && norm(l.name) === norm(want.name))) continue;
      await patchLevel(d, orgId, level.id, want);
    }
  }

  if (can(u, "roles")) {
    const roles = await listRoles(d, orgId);
    const editor = { userId: u.userId, orgId, roleId: u.roleId, permissions: u.permissions };
    for (const r of ["account_manager", "senior_chief", "chief_scribe"] as const) {
      const now = roles.find((x) => x.id === r);
      if (!now || now.name === k.roles[r]) continue;
      // A custom role already called this: keep the built-in's name rather than fail the kit.
      if (roles.some((x) => x.id !== r && norm(x.name) === norm(k.roles[r]))) continue;
      try {
        await updateRole(d, editor, r, { name: k.roles[r] });
      } catch (e) {
        if (!(e instanceof RoleError)) throw e;
      }
    }
  }

  let addedCredentials = 0;
  let pathId: string | null = null;
  let rulesAdded = 0;
  if (can(u, "lists")) {
    // Credential types: add the ones not there yet.
    const have = await credentialNames(d, orgId);
    const ids = new Map<string, string>();
    for (const c of k.credentials) {
      const existing = have.get(norm(c.name));
      if (existing) {
        ids.set(c.key, existing);
        continue;
      }
      const id = newId("rqt");
      const { key: _key, ...row } = c;
      await d.insert(schema.requirementTypes).values({ id, orgId, ...row });
      ids.set(c.key, id);
      addedCredentials++;
    }

    // Training path: a draft to review and publish on Settings > Training steps.
    if (k.path) {
      pathId = await pathByName(d, orgId, k.path.name);
      if (!pathId) {
        pathId = await createPath(d, orgId, k.path.name);
        const steps: TrainingStep[] = k.path.steps.map(({ credential, ...s }) =>
          TrainingStepInput.parse({ ...s, requirementTypeId: credential ? (ids.get(credential) ?? null) : null }),
        );
        const saved = await saveDraft(d, orgId, pathId, steps);
        if (saved === "not_found" || "error" in saved) throw new KitError("Couldn't write the training path.");
      }
    }

    // Shift rules: added to the draft (made from the published rules when there is none).
    if (k.rules.length) {
      const view = await getRulesView(d, orgId);
      const rules: ShiftRule[] = [...(view.draft ?? view.published).rules];
      const keys = new Set(rules.map(ruleKey));
      for (const r of k.rules) {
        const rule: ShiftRule = {
          id: ruleIdFor(r.kind, rules.map((x) => x.id)),
          kind: r.kind,
          mode: r.mode,
          scope: { kind: "all" },
          requirementTypeId: r.kind === "credential" ? (ids.get(r.credential!) ?? null) : null,
          trainingPathId: r.kind === "training" ? pathId : null,
        };
        if ((rule.kind === "credential" && !rule.requirementTypeId) || (rule.kind === "training" && !rule.trainingPathId)) continue;
        if (keys.has(ruleKey(rule))) continue;
        keys.add(ruleKey(rule));
        rules.push(rule);
        rulesAdded++;
      }
      if (rulesAdded) {
        const saved = await saveRulesDraft(d, orgId, rules);
        if ("error" in saved) throw new KitError(saved.error);
      }
    }
  }

  return { words: await getWords(d, orgId), addedCredentials, pathId, rulesAdded };
}
