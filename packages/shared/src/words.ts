/**
 * Words (readiness WS6, docs/adr/0066). Each company says what it calls its workers, its places and
 * the people they work with, and Roster uses those words in its menus, page titles and role labels.
 *
 * Three places hold a company's words, so each word has one home:
 * - `org_words` holds the words this page edits: the worker, the place (site) and the provider.
 * - The org structure's anchor levels hold "Client" and "Division" (Settings > Structure).
 * - The built-in roles hold "Senior Account Manager", "Senior Chief Scribe" and "Chief Scribe"
 *   (Settings > Roles).
 * The API joins them into one `Words` object on /api/me, so every screen reads one thing.
 *
 * An org that changed nothing gets MEDICAL_SCRIBE_WORDS, which are exactly the words Roster used
 * before, so existing companies see no change. A "starter kit" is a named set of words plus default
 * lists (credential types, a training path, shift rules); Medical assistants is the second one.
 *
 * Zod-free on purpose: start-up code (the menu) reads it. Input schemas are in words-input.ts.
 */
import type { Role } from "./domain";
import { ROLE_LABELS } from "./role-labels";

/** A word in its singular and plural forms, written as it reads mid-sentence ("scribe", "scribes"). */
export interface Word {
  one: string;
  many: string;
}

/** The words a company edits on Settings > Words. */
export const OWN_WORD_KEYS = ["worker", "place", "provider"] as const;
export type OwnWordKey = (typeof OWN_WORD_KEYS)[number];

export const STARTER_KITS = ["medical_scribes", "medical_assistants"] as const;
export type StarterKit = (typeof STARTER_KITS)[number];

/** The built-in manager roles whose names are words too (custom roles are the company's own names). */
export type BuiltinRoleWord = "account_manager" | "senior_chief" | "chief_scribe";

export interface Words {
  /** The starter kit the company last applied; null when it never picked one. */
  kit: StarterKit | null;
  worker: Word;
  place: Word;
  provider: Word;
  /** The structure's Client and Division levels, as named in Settings > Structure. */
  client: Word;
  division: Word;
  /** Built-in role names, as named in Settings > Roles. */
  roles: Record<BuiltinRoleWord, string>;
}

/** Roster's words before WS6, and the default until a company picks its own: the medical scribe kit's. */
export const MEDICAL_SCRIBE_WORDS: Words = {
  kit: null,
  worker: { one: "scribe", many: "scribes" },
  place: { one: "site", many: "sites" },
  provider: { one: "provider", many: "providers" },
  client: { one: "client", many: "clients" },
  division: { one: "division", many: "divisions" },
  roles: { account_manager: "Senior Account Manager", senior_chief: "Senior Chief Scribe", chief_scribe: "Chief Scribe" },
};

export const OWN_WORD_INFO: Record<OwnWordKey, { label: string; hint: string; example: string }> = {
  worker: { label: "The people you schedule", hint: "Menus, page titles, the portal's name and their role.", example: "medical assistant" },
  place: { label: "Where they work", hint: "The places shifts happen.", example: "clinic" },
  provider: { label: "Who they work with", hint: "The clinicians each shift supports.", example: "physician" },
};

// ---------------------------------------------------------------------------
// Writing words on screen (docs/design/words.md: sentence case, role names keep their capitals).

/** "scribe" -> "Scribe". Leaves the rest as written, so "EMT" or "Lead MA" keep their capitals. */
export const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/**
 * A level's name as stored ("Division") to a mid-sentence word ("division"). Names that are all
 * capitals or start with two capitals ("MA team", "ICU") are left as written.
 */
export function lowerWord(s: string): string {
  if (!s || /^[A-Z]{2}/.test(s)) return s;
  return s[0]!.toLowerCase() + s.slice(1);
}

/** The label for a person's role: the worker word for workers, the company's built-in role names for managers. */
export function roleWord(role: Role, words: Words = MEDICAL_SCRIBE_WORDS): string {
  if (role === "scribe") return cap(words.worker.one);
  if (role === "account_manager" || role === "senior_chief" || role === "chief_scribe") return words.roles[role];
  return ROLE_LABELS[role];
}

/** Words with any part missing or blank, as stored or as an older /api/me sends them. */
export interface PartialWords {
  kit?: StarterKit | null;
  worker?: Partial<Word>;
  place?: Partial<Word>;
  provider?: Partial<Word>;
  client?: Partial<Word>;
  division?: Partial<Word>;
  roles?: Partial<Record<BuiltinRoleWord, string>>;
}

/** Fills missing or blank parts from the defaults, so a partial answer is still whole. */
export function resolveWords(w: PartialWords | null | undefined): Words {
  const d = MEDICAL_SCRIBE_WORDS;
  if (!w) return d;
  const word = (x: Partial<Word> | undefined, def: Word): Word => ({ one: x?.one?.trim() || def.one, many: x?.many?.trim() || def.many });
  return {
    kit: w.kit ?? null,
    worker: word(w.worker, d.worker),
    place: word(w.place, d.place),
    provider: word(w.provider, d.provider),
    client: word(w.client, d.client),
    division: word(w.division, d.division),
    roles: {
      account_manager: w.roles?.account_manager?.trim() || d.roles.account_manager,
      senior_chief: w.roles?.senior_chief?.trim() || d.roles.senior_chief,
      chief_scribe: w.roles?.chief_scribe?.trim() || d.roles.chief_scribe,
    },
  };
}

/** Whether these are Roster's default words (nothing to show as changed). */
export const sameWords = (a: Words, b: Words) => JSON.stringify({ ...a, kit: null }) === JSON.stringify({ ...b, kit: null });

/**
 * A plural from a singular, for the Words form's first guess: "clinic" -> "clinics",
 * "nurse" -> "nurses", "facility" -> "facilities", "coach" -> "coaches". People can change it.
 */
export function guessPlural(one: string): string {
  const s = one.trim();
  if (!s) return s;
  if (/[^aeiou]y$/i.test(s)) return `${s.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(s)) return `${s}es`;
  return `${s}s`;
}

// ---------------------------------------------------------------------------
// Starter kits: words plus default lists. Applying one never deletes anything: it renames, adds
// credential types that aren't there yet, and writes the training path and shift rules as drafts
// to review and publish on their own pages (docs/adr/0057, 0064).

export interface KitCredential {
  /** Stable key, for the kit's training steps and shift rules to point at before ids exist. */
  key: string;
  name: string;
  renewalMonths: number | null;
  remindDaysBefore: number;
  requiredForStart: boolean;
  uploadRequired: boolean;
  workerMayAdd: boolean;
}

export interface KitStep {
  id: string;
  title: string;
  hint: string | null;
  kind: "task" | "upload" | "approval" | "booked_shifts" | "automatic";
  who: "worker" | "manager" | "trainer";
  dueDay: number | null;
  selfTick: boolean;
  check?: "app_installed" | "push_on" | "has_phone" | "intro_meeting" | "signed_in" | "details_confirmed";
  /** upload: the kit credential's key. */
  credential?: string;
  shiftsNeeded?: number;
  signoff?: { items: string[]; needed: number };
  link?: string;
}

export interface KitRule {
  kind: "credential" | "training";
  mode: "warn" | "block";
  /** credential: the kit credential's key. training: the kit's path. */
  credential?: string;
}

export interface StarterKitInfo {
  id: StarterKit;
  name: string;
  blurb: string;
  /** Own words (worker, place, provider). */
  words: Record<OwnWordKey, Word>;
  /** Names for the structure's anchor levels, singular and plural as stored ("Team", "Teams"). */
  levels: { client: { name: string; plural: string }; division: { name: string; plural: string } };
  roles: Record<BuiltinRoleWord, string>;
  credentials: KitCredential[];
  /** A training path written as a draft, or none. */
  path: { name: string; steps: KitStep[] } | null;
  rules: KitRule[];
}

export const STARTER_KIT_INFO: Record<StarterKit, StarterKitInfo> = {
  medical_scribes: {
    id: "medical_scribes",
    name: "Medical scribes",
    blurb: "Scribes, sites, providers, clients and divisions, led by Chief Scribes. Roster's words from the start.",
    words: { worker: MEDICAL_SCRIBE_WORDS.worker, place: MEDICAL_SCRIBE_WORDS.place, provider: MEDICAL_SCRIBE_WORDS.provider },
    levels: { client: { name: "Client", plural: "Clients" }, division: { name: "Division", plural: "Divisions" } },
    roles: MEDICAL_SCRIBE_WORDS.roles,
    // The medical scribe lists are already Roster's defaults (credential types seeded by Attendance,
    // the "New scribe" path, provider preference rule), so this kit only puts the words back.
    credentials: [],
    path: null,
    rules: [],
  },
  medical_assistants: {
    id: "medical_assistants",
    name: "Medical assistants",
    blurb: "Medical assistants in clinics, led by Lead Medical Assistants, with BLS, certification and health records checked before they work.",
    words: {
      worker: { one: "medical assistant", many: "medical assistants" },
      place: { one: "clinic", many: "clinics" },
      provider: { one: "provider", many: "providers" },
    },
    levels: { client: { name: "Client", plural: "Clients" }, division: { name: "Team", plural: "Teams" } },
    roles: { account_manager: "Senior Account Manager", senior_chief: "Clinical Supervisor", chief_scribe: "Lead Medical Assistant" },
    credentials: [
      { key: "bls", name: "BLS (CPR) card", renewalMonths: 24, remindDaysBefore: 60, requiredForStart: true, uploadRequired: true, workerMayAdd: true },
      { key: "certification", name: "Medical assistant certification (CCMA, CMA or RMA)", renewalMonths: 24, remindDaysBefore: 60, requiredForStart: true, uploadRequired: true, workerMayAdd: true },
      { key: "tb", name: "TB test", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: true, uploadRequired: true, workerMayAdd: true },
      { key: "hep_b", name: "Hepatitis B vaccination", renewalMonths: null, remindDaysBefore: 30, requiredForStart: true, uploadRequired: true, workerMayAdd: true },
      { key: "flu", name: "Flu shot", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: false, uploadRequired: true, workerMayAdd: true },
      { key: "hipaa", name: "HIPAA training", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: true, uploadRequired: false, workerMayAdd: false },
    ],
    path: {
      name: "New medical assistant",
      steps: [
        { id: "signed_in", title: "Sign in to Roster", hint: "From the invite email.", kind: "automatic", who: "worker", dueDay: 1, selfTick: true, check: "signed_in" },
        { id: "push", title: "Turn on notifications", hint: "Hear about schedule changes right away.", kind: "automatic", who: "worker", dueDay: 1, selfTick: true, check: "push_on" },
        { id: "bls", title: "Upload your BLS card", hint: null, kind: "upload", who: "worker", dueDay: 3, selfTick: false, credential: "bls", link: "/me" },
        { id: "certification", title: "Upload your certification", hint: "CCMA, CMA or RMA.", kind: "upload", who: "worker", dueDay: 3, selfTick: false, credential: "certification", link: "/me" },
        { id: "tb", title: "Upload your TB test", hint: "From the last 12 months.", kind: "upload", who: "worker", dueDay: 3, selfTick: false, credential: "tb", link: "/me" },
        { id: "hep_b", title: "Upload your hepatitis B record", hint: null, kind: "upload", who: "worker", dueDay: 7, selfTick: false, credential: "hep_b", link: "/me" },
        { id: "orientation", title: "Clinic orientation", hint: "Walk the clinic, meet the team, learn where supplies are.", kind: "task", who: "manager", dueDay: 5, selfTick: false },
        { id: "shadow", title: "Book shadow shifts", hint: "With a trainer, on the Training page.", kind: "booked_shifts", who: "manager", dueDay: 5, selfTick: false, shiftsNeeded: 2, link: "/training" },
        {
          id: "skills",
          title: "Skills check-off",
          hint: "The trainer checks each skill on a shadow shift.",
          kind: "approval",
          who: "trainer",
          dueDay: 14,
          selfTick: false,
          signoff: { items: ["Vital signs", "Rooming patients", "Injections", "Point-of-care tests", "EHR charting"], needed: 1 },
        },
      ],
    },
    rules: [
      { kind: "credential", mode: "block", credential: "bls" },
      { kind: "credential", mode: "block", credential: "certification" },
      { kind: "credential", mode: "warn", credential: "tb" },
      { kind: "training", mode: "warn" },
    ],
  },
};

/** The words a kit gives, as one Words object (levels lowered for mid-sentence use). */
export function kitWords(kit: StarterKit): Words {
  const k = STARTER_KIT_INFO[kit];
  return {
    kit,
    ...k.words,
    client: { one: lowerWord(k.levels.client.name), many: lowerWord(k.levels.client.plural) },
    division: { one: lowerWord(k.levels.division.name), many: lowerWord(k.levels.division.plural) },
    roles: k.roles,
  };
}

/** What applying a kit would change, for the preview before it happens. */
export interface KitPreview {
  kit: StarterKit;
  /** Words that change: what Roster says now and what it will say. */
  words: { label: string; from: string; to: string }[];
  /** Credential types it adds; ones already there by name are skipped. */
  addCredentials: string[];
  skipCredentials: string[];
  /** The training path it writes as a draft, or null. "exists" = a path of that name is already there. */
  path: { name: string; steps: number; exists: boolean } | null;
  /** Shift rules it adds to the draft. */
  rules: string[];
  /** Parts the signed-in manager can't change (they need another permission); left as they are. */
  skipped: string[];
}

export interface KitResult {
  words: Words;
  addedCredentials: number;
  /** The training path id written as a draft, when the kit has one. */
  pathId: string | null;
  rulesAdded: number;
}
