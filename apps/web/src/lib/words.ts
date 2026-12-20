/**
 * The company's words in the web app (readiness WS6, docs/adr/0066). /api/me carries them (absent
 * = Roster's defaults, ScribeAmerica's); useWords() fills in the rest and adds the forms screens
 * need, so a component writes `w.Workers` instead of "Scribes".
 *
 * Start with the most visible places: the menu, page titles, role labels, the portal's name.
 * Sentences deeper in the app still say "scribe" until they are moved over (docs/design/words.md).
 */
import { cap, resolveWords, roleWord, type Words } from "@scribe-ops/shared";
import type { Role } from "@scribe-ops/shared";
import { useMeMaybe } from "./auth";

export interface WordForms {
  words: Words;
  /** "scribe", "scribes", "Scribe", "Scribes" */
  worker: string;
  workers: string;
  Worker: string;
  Workers: string;
  place: string;
  places: string;
  Place: string;
  Places: string;
  provider: string;
  providers: string;
  Provider: string;
  Providers: string;
  client: string;
  clients: string;
  Client: string;
  Clients: string;
  division: string;
  divisions: string;
  Division: string;
  Divisions: string;
  /** A person's role label: the worker word for workers, the company's built-in role names. */
  role: (role: Role) => string;
}

export function wordForms(words: Words): WordForms {
  const f = (one: string, many: string) => ({ one, many, One: cap(one), Many: cap(many) });
  const wk = f(words.worker.one, words.worker.many);
  const pl = f(words.place.one, words.place.many);
  const pr = f(words.provider.one, words.provider.many);
  const cl = f(words.client.one, words.client.many);
  const dv = f(words.division.one, words.division.many);
  return {
    words,
    worker: wk.one, workers: wk.many, Worker: wk.One, Workers: wk.Many,
    place: pl.one, places: pl.many, Place: pl.One, Places: pl.Many,
    provider: pr.one, providers: pr.many, Provider: pr.One, Providers: pr.Many,
    client: cl.one, clients: cl.many, Client: cl.One, Clients: cl.Many,
    division: dv.one, divisions: dv.many, Division: dv.One, Divisions: dv.Many,
    role: (r) => roleWord(r, words),
  };
}

const cache = new WeakMap<object, WordForms>();
const DEFAULT = wordForms(resolveWords(null));

/** The signed-in company's words. Outside the signed-in app, Roster's defaults. */
export function useWords(): WordForms {
  const me = useMeMaybe();
  const raw = me?.words;
  if (!raw) return DEFAULT;
  let forms = cache.get(raw);
  if (!forms) {
    forms = wordForms(resolveWords(raw));
    cache.set(raw, forms);
  }
  return forms;
}
