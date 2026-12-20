/**
 * Input schemas for Settings > Words (docs/adr/0066). Apart from words.ts, which start-up code reads
 * without loading zod.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { OWN_WORD_KEYS, STARTER_KITS } from "./words";

const part = patientSafe(
  z
    .string()
    .trim()
    .min(1, "Write a word.")
    .max(40, "Up to 40 letters.")
    .regex(/^[\p{L}][\p{L}\p{N} '&./-]*$/u, "Letters, numbers, spaces and ' & . / - only."),
);

export const WordInput = z.object({ one: part, many: part });

/** PUT /api/words: the words to change; a word left out stays as it is. */
export const WordsInput = z.object(Object.fromEntries(OWN_WORD_KEYS.map((k) => [k, WordInput.optional()])) as Record<(typeof OWN_WORD_KEYS)[number], z.ZodOptional<typeof WordInput>>).strict();
export type WordsInput = z.infer<typeof WordsInput>;

export const StarterKitId = z.enum(STARTER_KITS);
