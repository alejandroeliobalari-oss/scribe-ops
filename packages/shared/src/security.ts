/**
 * Security and ops settings (workstream 1, docs/adr/0014): session controls, data retention,
 * backups, error alerts and the Activity Log export. Pure rules shared by the API and web app.
 */
import { z } from "zod";

export const RETENTION_KINDS = ["notifications", "processedEmails", "emailOutbox", "automationLog", "activityLog"] as const;
export type RetentionKind = (typeof RETENTION_KINDS)[number];

export const RETENTION_LABELS: Record<RetentionKind, { label: string; help: string; min: number }> = {
  notifications: { label: "Read notifications", help: "Bell notifications that have been read.", min: 7 },
  processedEmails: { label: "Processed email ids", help: "Ids of inbox emails the assistant already read (never their text).", min: 7 },
  emailOutbox: { label: "Sent email log", help: "Recent emails under Settings > Email, with their subject and text.", min: 30 },
  automationLog: { label: "Automation counts", help: "What the app did on its own, used by Metrics.", min: 90 },
  activityLog: { label: "Activity Log", help: "Who changed what. Kept at least a year for audits.", min: 365 },
};

export const SecuritySettings = z.object({
  /** Signs people out after this many idle minutes (when the "Idle sign-out" feature is on). */
  idleTimeoutMinutes: z.number().int().min(5).max(24 * 60),
  /** Days to keep each kind of record; null keeps it forever. */
  retention: z.object({
    notifications: z.number().int().min(7).max(3650).nullable(),
    processedEmails: z.number().int().min(7).max(3650).nullable(),
    emailOutbox: z.number().int().min(30).max(3650).nullable(),
    automationLog: z.number().int().min(90).max(3650).nullable(),
    activityLog: z.number().int().min(365).max(3650).nullable(),
  }),
  /** Where error alerts go; null = every Senior Account Manager (or Senior Chief Scribe if there is none). */
  alertEmail: z.string().email().nullable(),
});
export type SecuritySettings = z.infer<typeof SecuritySettings>;

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  idleTimeoutMinutes: 60,
  retention: { notifications: 90, processedEmails: 90, emailOutbox: 365, automationLog: 730, activityLog: 730 },
  alertEmail: null,
};

export const SessionView = z.object({
  /** Short public id (not the token). */
  id: z.string(),
  current: z.boolean(),
  device: z.string(),
  createdAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
});
export type SessionView = z.infer<typeof SessionView>;

export const BackupRun = z.object({
  id: z.string(),
  trigger: z.enum(["nightly", "manual"]),
  status: z.enum(["running", "ok", "failed", "no_storage"]),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  tables: z.number().nullable(),
  rows: z.number().nullable(),
  error: z.string().nullable(),
});
export type BackupRun = z.infer<typeof BackupRun>;

export const BackupStatus = z.object({
  /** Whether nightly copies can be stored (R2 bucket bound). */
  storage: z.boolean(),
  /** Whether the "Nightly backups" Feature Flag is on (off until Roster is paid for). */
  enabled: z.boolean(),
  keepDays: z.number(),
  runs: z.array(BackupRun),
});
export type BackupStatus = z.infer<typeof BackupStatus>;

export const OpsErrorView = z.object({
  id: z.string(),
  where: z.string(),
  message: z.string(),
  count: z.number(),
  firstAt: z.string(),
  lastAt: z.string(),
  alertedAt: z.string().nullable(),
});
export type OpsErrorView = z.infer<typeof OpsErrorView>;

/** Readable device name from a User-Agent, e.g. "Chrome on Mac". Never stores the raw string. */
export function deviceName(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/**
 * One CSV cell. Quotes when needed, and defuses cells that a spreadsheet would run as a
 * formula (=, +, -, @, tab, CR), since exports are opened in Excel and Google Sheets.
 */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
