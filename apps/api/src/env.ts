import type { Role } from "@scribe-ops/shared";
import type { LiveHub } from "./live/hub";

export interface Bindings {
  DB: D1Database;
  /** Preference Document files. Absent until R2 is enabled on the Cloudflare account; uploads then answer 503. */
  DOCS?: R2Bucket;
  /** Nightly backups (ops/backup.ts). Optional: falls back to DOCS under _backups/, or skips when neither is bound. */
  BACKUPS?: R2Bucket;
  /** Workers AI, used by the assistant to turn emails into Suggestions (docs/adr/0006). */
  AI: Ai;
  LIVE: DurableObjectNamespace<LiveHub>;
  APP_URL: string;
  API_URL: string;
  ALLOWED_EMAIL_DOMAIN: string;
  FIRST_ADMIN_EMAIL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Base64 32-byte key that encrypts stored Google refresh tokens (secret). */
  TOKEN_ENCRYPTION_KEY?: string;
  DEV_LOGIN?: string;
}

export interface SessionUser {
  userId: string;
  orgId: string;
  email: string;
  name: string;
  role: Role;
  scribeId: string | null;
  /** Divisions a Chief Scribe manages; null = all (senior roles) or not applicable (Scribes). */
  divisionIds: string[] | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { user: SessionUser; activity?: import("./activity/middleware").ActivityOverride };
};
