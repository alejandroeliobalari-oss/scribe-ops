/**
 * Google API access as the Admin (Gmail send/read, Calendar).
 * Stub from the foundation: the email workstream implements the OAuth
 * consent flow and token storage; the assistant workstream reuses this.
 */
import type { Bindings } from "../env";

export class GoogleNotConnectedError extends Error {
  constructor() {
    super("Google account not connected for email/calendar");
  }
}

/** Returns a valid access token for the org's connected Admin Google account, refreshing if needed. */
export async function getGoogleAccessToken(_env: Bindings, _orgId: string): Promise<string> {
  throw new GoogleNotConnectedError();
}
