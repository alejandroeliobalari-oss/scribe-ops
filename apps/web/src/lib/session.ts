/**
 * Session helpers shared by sign-out, idle sign-out and "sign in again" (PUB5).
 * A session that ends by itself (expired cookie) keeps the page and asks for sign-in in a dialog;
 * a deliberate sign-out goes to the sign-in page.
 */
let signingOut = false;

/** Call before a deliberate sign-out, so the app goes to the sign-in page instead of asking to sign in again. */
export const markSigningOut = () => {
  signingOut = true;
};
export const isSigningOut = () => signingOut;
/** After signing in again, the next sign-out is deliberate again. */
export const resetSigningOut = () => {
  signingOut = false;
};

/** The sign-in page returns here after signing in (PUB2, read by routes/login.tsx). */
export const RETURN_TO_KEY = "roster.return-to";
export function rememberReturnTo(): void {
  try {
    sessionStorage.setItem(RETURN_TO_KEY, window.location.pathname + window.location.search);
  } catch {
    // Storage blocked: the sign-in page opens the start page.
  }
}

/** Fired by lib/api.ts when any request comes back 401 Unauthorized. */
export const SESSION_ENDED_EVENT = "roster:session-ended";
