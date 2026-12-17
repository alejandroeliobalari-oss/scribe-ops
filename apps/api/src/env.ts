import type { LiveHub } from "./live/hub";

export interface Bindings {
  DB: D1Database;
  DOCS: R2Bucket;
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
  role: "admin" | "scribe";
  scribeId: string | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { user: SessionUser; activity?: import("./activity/middleware").ActivityOverride };
};
