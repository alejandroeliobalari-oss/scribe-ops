/**
 * Who gets what on the org's live sockets (docs/adr/0060). Pure, so it's tested without a
 * Durable Object; live/hub.ts does the sending.
 *
 * Each socket carries who it belongs to. The hub keeps, for each connected person, the channels
 * they may read (worked out by the API when the socket opens, and again when their list
 * changes). A chat message goes only to sockets of people who read its channel.
 */
export interface SocketTag {
  /** User id. */
  u: string;
  /** Display name, for "is typing". */
  n: string;
}

export function readTag(x: unknown): SocketTag | null {
  if (!x || typeof x !== "object") return null;
  const v = x as Record<string, unknown>;
  return typeof v.u === "string" && typeof v.n === "string" ? { u: v.u, n: v.n } : null;
}

/** The sockets to send to: those whose person is in `users`, leaving out `except` (the sender's own). */
export function pick<S>(sockets: { ws: S; tag: SocketTag | null }[], users: ReadonlySet<string>, except?: string): S[] {
  return sockets.filter((s) => s.tag && users.has(s.tag.u) && s.tag.u !== except).map((s) => s.ws);
}

/** Whether this person has any other open socket than `self` (for online / offline). */
export function othersOf<S>(sockets: { ws: S; tag: SocketTag | null }[], user: string, self: S): number {
  return sockets.filter((s) => s.ws !== self && s.tag?.u === user).length;
}

/** People online, once each. */
export function onlineIds(sockets: { tag: SocketTag | null }[]): string[] {
  return [...new Set(sockets.flatMap((s) => (s.tag ? [s.tag.u] : [])))];
}

/** Channel ids as the API passes them to the hub: comma separated, each a plain id. */
export function parseChannelList(v: string | null): string[] {
  if (!v) return [];
  return [...new Set(v.split(",").map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s)))].slice(0, 2000);
}
