/**
 * Directory and Preference Document contracts. Owned by the "Directories, documents and metrics" workstream.
 */
import { z } from "zod";
import { ProviderInput, ScribeInput } from "./domain";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

/** PATCH body for a Scribe. Nullable fields can be cleared. Changing lastDayAvailable stamps ldaConfirmedAt. */
export const ScribeUpdate = ScribeInput.partial().extend({
  personalEmail: z.string().email().nullable().optional(),
  phone: z.string().nullable().optional(),
  startDate: isoDate.nullable().optional(),
});
export type ScribeUpdate = z.infer<typeof ScribeUpdate>;

/** PUT body replacing a Scribe's Site Trainings. */
export const SiteTrainingsInput = z.object({ siteIds: z.array(id) });

export const ProviderUpdate = ProviderInput.partial().extend({
  email: z.string().email().nullable().optional(),
  phone: z.string().nullable().optional(),
  specialty: z.string().nullable().optional(),
  /** Left out = unchanged (partial() would otherwise keep ProviderInput's [] default and clear them). */
  siteIds: z.array(z.string().min(1)).optional(),
});
export type ProviderUpdate = z.infer<typeof ProviderUpdate>;

export interface DirectoryScribe {
  id: string;
  name: string;
  workEmail: string;
  personalEmail: string | null;
  phone: string | null;
  startDate: string | null;
  lastDayAvailable: string | null;
  ldaConfirmedAt: string | null;
  active: boolean;
  soloFrom: string | null;
  onProbation: boolean;
  userId: string | null;
  siteIds: string[];
  languages: string[];
  gender: "female" | "male" | null;
  /** Divisions (docs/adr/0023). */
  divisionIds: string[];
}

export interface DirectoryProvider {
  id: string;
  name: string;
  email: string | null;
  /** Copied on every provider email (Automatic emails). */
  teamEmails: string[];
  phone: string | null;
  specialty: string | null;
  siteIds: string[];
  divisionId: string | null;
  language: string | null;
  genderPreference: "female" | "male" | null;
  documentCount: number;
  /** Provider start and end dates (PRO5); null = open-ended. */
  startDate: string | null;
  endDate: string | null;
}

export interface PreferenceDocument {
  id: string;
  providerId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedBy: string;
  createdAt: string;
}

/** A provider a Scribe works with, and that provider's Preference Documents. */
export interface MyProvider {
  id: string;
  name: string;
  specialty: string | null;
  nextShiftAt: string | null;
  documents: PreferenceDocument[];
}

/** Upload rules for Preference Documents (checked in the API; mirrored in the upload UI). */
export const PREFERENCE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const PREFERENCE_DOCUMENT_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "image/png",
  "image/jpeg",
] as const;
