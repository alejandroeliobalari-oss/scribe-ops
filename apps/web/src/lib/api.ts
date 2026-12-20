/**
 * Fetch wrapper for the Worker API. Same-origin in dev (Vite proxy);
 * set VITE_API_URL when the API is on another origin.
 */
export const API_URL: string = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  constructor(public status: number, public body: unknown) {
    super(`API ${status}`);
  }
}

/** View as (ADM5, workstream 8): the user a senior manager is looking as, kept for this tab only. */
export const VIEW_AS_KEY = "roster.viewAs";
const viewAsHeader = (): Record<string, string> => {
  try {
    const id = sessionStorage.getItem(VIEW_AS_KEY);
    return id ? { "x-roster-view-as": id } : {};
  } catch {
    return {};
  }
};

/** True while this tab is viewing Roster as someone else: first-visit tours stay closed. */
export const viewingAs = (): boolean => Object.keys(viewAsHeader()).length > 0;

/** `asMe` sends the request as the signed-in person even while viewing as someone (the user type switcher's own calls). */
export async function api<T>(path: string, { asMe, ...init }: RequestInit & { asMe?: boolean } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...(asMe ? {} : viewAsHeader()), ...init.headers },
  });
  if (!res.ok) {
    // The session ended mid-visit: the shell asks to sign in again without leaving the page (PUB5).
    if (res.status === 401 && !path.startsWith("/auth") && path !== "/api/me") window.dispatchEvent(new Event("roster:session-ended"));
    throw new ApiError(res.status, await res.json().catch(() => null));
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const get = <T,>(path: string) => api<T>(path);
/** `signal` lets a long job be cancelled (MOT9): the request stops and the promise rejects with an AbortError. */
export const post = <T,>(path: string, body?: unknown, opts: { signal?: AbortSignal } = {}) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), signal: opts.signal });
export const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const del = (path: string) => api<void>(path, { method: "DELETE" });
