import type { Permission, Role } from "@scribe-ops/shared";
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
  /**
   * Multi-company addresses (docs/adr/0067): with this set (e.g. "rosterapp.com"), each company
   * is at `<slug>.<domain>` and the bare domain is the shared sign-in root. Unset = one address
   * for everything (today's workers.dev site, staging, local dev).
   */
  ROSTER_DOMAIN?: string;
  FIRST_ADMIN_EMAIL: string;
  /**
   * Roster staff who may open the owner console (docs/adr/0071): emails, separated by commas.
   * Unset = FIRST_ADMIN_EMAIL, the person who set this site up. Removing an email ends its access at once.
   */
  ROSTER_STAFF_EMAILS?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Base64 32-byte key that encrypts stored Google refresh tokens (secret). */
  TOKEN_ENCRYPTION_KEY?: string;
  DEV_LOGIN?: string;
  /** How many companies one run of a per-company job may take (ops/org-batch.ts, docs/adr/0069). Default 25. */
  JOB_ORGS_PER_RUN?: string;
  /** "1" turns on the user type switcher (View as, docs/adr/0021). Local and staging only, never live. */
  USER_SWITCHER?: string;
  // Notifications and messaging (workstream 6). All secrets; each feature stays off without them.
  /** Web push VAPID key pair (base64url) and contact (mailto: or https:). */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** SMS (off until Ale turns it on): Telnyx API key, or Twilio account SID + auth token, and the shared sending number (E.164); a company may have its own (company/numbers.ts). */
  TELNYX_API_KEY?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  SMS_FROM_NUMBER?: string;
  /** Telnyx only: the account public key (base64) that signs inbound text webhooks (Reply YES, docs/adr/0026). */
  TELNYX_PUBLIC_KEY?: string;
  /** WhatsApp Business number (off until Ale turns it on): Meta app secret, webhook verify token, Graph API token, phone number id. */
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  /** Free-plan limits watch (OPS2, docs/adr/0032), optional secrets: a Cloudflare API token with Account Analytics: Read, and the account id. */
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Report a problem → public feedback board (docs/adr/0055): the intake's full address (a var) and the shared signing secret. Unset = reports wait in Roster. */
  FEEDBACK_INTAKE_URL?: string;
  FEEDBACK_INTAKE_SECRET?: string;
}

export interface SessionUser {
  userId: string;
  orgId: string;
  email: string;
  name: string;
  role: Role;
  /**
   * What this user may do, from their role (custom or built-in, docs/adr/0065). Empty for
   * Scribes and outside logins. Check with allowed(user, permission) from @scribe-ops/shared.
   */
  permissions: Permission[];
  /** Their role's id (a built-in kind or rol_...) and name; null for Scribes and outside logins. */
  roleId: string | null;
  roleName: string | null;
  scribeId: string | null;
  /** Divisions a Chief Scribe manages; null = all (senior roles) or not applicable (Scribes). */
  divisionIds: string[] | null;
  /** A Senior Chief Scribe limited to these Clients (docs/adr/0035); null = not limited by Client. */
  clientIds?: string[] | null;
  /** Client logins (role "client", docs/adr/0036): the one Client whose metrics they see. */
  clientId?: string | null;
  /** Roster support looking at this company, read only, under a grant (docs/adr/0071). Not a real user: userId matches no row. */
  support?: { staffEmail: string; staffName: string; grantId: string; endsAt: string };
  /** View as (ADM5): set when a senior manager is looking as this user (they act as this user). */
  viewAsBy?: { userId: string; name: string };
  /** Cover when away (ADM6): managers whose Divisions this user covers today. */
  coveringFor?: { userId: string; name: string }[];
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { user: SessionUser; staff: import("./owner/staff").Staff; activity?: import("./activity/middleware").ActivityOverride };
};
