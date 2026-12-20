/**
 * Words (readiness WS6, docs/adr/0066). getWords() joins the company's three homes for words into
 * one Words object: org_words (worker, place, provider, the kit), the structure's anchor levels
 * (Client, Division) and the built-in roles' names. Read-only: it never materializes the structure
 * or seeds anything, so /api/me stays a plain read.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { MEDICAL_SCRIBE_WORDS, OWN_WORD_KEYS, STARTER_KITS, lowerWord, resolveWords, sameWords, type OwnWordKey, type StarterKit, type Word, type Words, type WordsInput } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

const { orgWords, orgLevels, orgRoles } = schema;

export async function getWords(d: DB, orgId: string): Promise<Words> {
  const [rows, levels, roles] = await Promise.all([
    d.select({ key: orgWords.key, value: orgWords.value }).from(orgWords).where(eq(orgWords.orgId, orgId)).all(),
    d.select({ anchor: orgLevels.anchor, name: orgLevels.name, plural: orgLevels.plural }).from(orgLevels).where(and(eq(orgLevels.orgId, orgId), isNotNull(orgLevels.anchor))).all(),
    d.select({ builtin: orgRoles.builtin, name: orgRoles.name }).from(orgRoles).where(and(eq(orgRoles.orgId, orgId), isNotNull(orgRoles.builtin))).all(),
  ]);
  const kv = new Map(rows.map((r) => [r.key, r.value]));
  const own = (k: OwnWordKey): Partial<Word> => ({ one: kv.get(`${k}.one`), many: kv.get(`${k}.many`) });
  const level = (a: "client" | "division"): Partial<Word> | undefined => {
    const l = levels.find((x) => x.anchor === a);
    return l ? { one: lowerWord(l.name), many: lowerWord(l.plural) } : undefined;
  };
  const role = (k: "account_manager" | "senior_chief" | "chief_scribe") => roles.find((r) => r.builtin === k)?.name;
  const kit = kv.get("kit");
  return resolveWords({
    kit: (STARTER_KITS as readonly string[]).includes(kit ?? "") ? (kit as StarterKit) : null,
    worker: own("worker"),
    place: own("place"),
    provider: own("provider"),
    client: level("client"),
    division: level("division"),
    roles: { account_manager: role("account_manager") ?? "", senior_chief: role("senior_chief") ?? "", chief_scribe: role("chief_scribe") ?? "" },
  });
}

/** For /api/me: the words, or undefined when they are all Roster's defaults (keeps the answer small). */
export async function wordsForMe(d: DB, orgId: string): Promise<Words | undefined> {
  const w = await getWords(d, orgId);
  return sameWords(w, MEDICAL_SCRIBE_WORDS) && !w.kit ? undefined : w;
}

/**
 * Saves the company's own words. A word saved back to its default deletes its rows, so a later
 * change of default still reaches companies that never touched it (as org_tunables does).
 */
export async function saveOwnWords(d: DB, orgId: string, input: WordsInput): Promise<void> {
  for (const k of OWN_WORD_KEYS) {
    const w = input[k];
    if (!w) continue;
    const def = MEDICAL_SCRIBE_WORDS[k];
    for (const form of ["one", "many"] as const) {
      const key = `${k}.${form}`;
      // Stored as written mid-sentence: "Medical assistant" becomes "medical assistant"; "EMT" stays.
      const value = lowerWord(w[form].trim());
      if (value === def[form]) {
        await d.delete(orgWords).where(and(eq(orgWords.orgId, orgId), eq(orgWords.key, key)));
      } else {
        await d.insert(orgWords).values({ orgId, key, value }).onConflictDoUpdate({ target: [orgWords.orgId, orgWords.key], set: { value } });
      }
    }
  }
}

export async function setKit(d: DB, orgId: string, kit: StarterKit): Promise<void> {
  await d.insert(orgWords).values({ orgId, key: "kit", value: kit }).onConflictDoUpdate({ target: [orgWords.orgId, orgWords.key], set: { value: kit } });
}

/** Puts every own word back to Roster's defaults (the kit stays recorded). */
export async function resetOwnWords(d: DB, orgId: string): Promise<void> {
  const keys = OWN_WORD_KEYS.flatMap((k) => [`${k}.one`, `${k}.many`]);
  await d.delete(orgWords).where(and(eq(orgWords.orgId, orgId), inArray(orgWords.key, keys)));
}
