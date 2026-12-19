import { DurableObject } from "cloudflare:workers";
import { readChatSocketSend, type ChatSocketMessage, type LiveEvent } from "@scribe-ops/shared";
import type { Bindings } from "../env";
import { liveActor } from "./actor";
import { onlineIds, othersOf, parseChannelList, pick, readTag, type SocketTag } from "./rooms";

/** Headers the Worker sets on the socket upgrade it passes in. Never taken from the browser. */
export const LIVE_USER = "x-roster-live-user";
export const LIVE_NAME = "x-roster-live-name";
export const LIVE_CHANNELS = "x-roster-live-channels";

/**
 * One LiveHub per org. Clients connect over WebSocket (hibernation API, so idle sockets cost
 * nothing); the API POSTs LiveEvents to /broadcast after writes.
 *
 * Chat (docs/adr/0060): each socket is tagged with its person, and the hub keeps the channels each
 * connected person may read (table subs, filled by the API). /chat sends a message only to those
 * readers. Typing and online status go through here in memory and are never stored.
 */
export class LiveHub extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    // Keep-alive pings are answered by Cloudflare without waking the hub, so they cost nothing
    // (audit 2026-12-19, docs/adr/0054). webSocketMessage stays as a fallback.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS subs (user_id TEXT NOT NULL, channel_id TEXT NOT NULL, PRIMARY KEY (user_id, channel_id))");
    ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS subs_channel ON subs (channel_id)");
  }

  private sockets(): { ws: WebSocket; tag: SocketTag | null }[] {
    return this.ctx.getWebSockets().map((ws) => ({ ws, tag: readTag(ws.deserializeAttachment()) }));
  }

  private setSubs(user: string, channels: string[]): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM subs WHERE user_id = ?", user);
      for (const id of channels) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO subs (user_id, channel_id) VALUES (?, ?)", user, id);
    });
  }

  private readersOf(channel: string): Set<string> {
    return new Set(this.ctx.storage.sql.exec<{ user_id: string }>("SELECT user_id FROM subs WHERE channel_id = ?", channel).toArray().map((r) => r.user_id));
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/broadcast" && req.method === "POST") {
      send(this.ctx.getWebSockets(), await req.text());
      return new Response(null, { status: 204 });
    }
    // A chat message or change, for the channel's readers only. `users` (a direct message's two
    // people) is used as given, so it arrives even before their socket knows the channel.
    if (url.pathname === "/chat" && req.method === "POST") {
      const { ch, users, data } = (await req.json()) as { ch: string; users?: string[]; data: ChatSocketMessage };
      const to = users ? new Set(users) : this.readersOf(ch);
      send(pick(this.sockets(), to), JSON.stringify(data));
      return new Response(null, { status: 204 });
    }
    // The API worked out a person's channels again (their list changed).
    if (url.pathname === "/subs" && req.method === "POST") {
      const { user, channels } = (await req.json()) as { user: string; channels: string[] };
      if (this.sockets().some((s) => s.tag?.u === user)) this.setSubs(user, channels.slice(0, 2000));
      return new Response(null, { status: 204 });
    }
    if (req.headers.get("upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      const user = req.headers.get(LIVE_USER);
      if (user) {
        const tag: SocketTag = { u: user, n: nameOf(req.headers.get(LIVE_NAME)) };
        server.serializeAttachment(tag);
        this.setSubs(user, parseChannelList(req.headers.get(LIVE_CHANNELS)));
        const all = this.sockets();
        server.send(JSON.stringify({ t: "presence.all", ids: onlineIds(all) } satisfies ChatSocketMessage));
        if (!othersOf(all, user, server)) send(all.filter((s) => s.ws !== server).map((s) => s.ws), JSON.stringify({ t: "presence", u: user, on: true } satisfies ChatSocketMessage));
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("not found", { status: 404 });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") return ws.send("pong");
    if (typeof message !== "string" || message.length > 300) return;
    const tag = readTag(ws.deserializeAttachment());
    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    const m = readChatSocketSend(parsed);
    if (!tag || !m) return;
    // Typing: only in a channel this person reads, and only to its other readers.
    const readers = this.readersOf(m.ch);
    if (!readers.has(tag.u)) return;
    send(pick(this.sockets(), readers, tag.u), JSON.stringify({ t: "typing", ch: m.ch, u: tag.u, n: tag.n } satisfies ChatSocketMessage));
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const tag = readTag(ws.deserializeAttachment());
    ws.close(code, "closing");
    if (!tag) return;
    const all = this.sockets().filter((s) => s.ws !== ws);
    if (othersOf(all, tag.u, ws)) return;
    // Their last screen closed: offline, and their channel list is worked out again next time.
    this.ctx.storage.sql.exec("DELETE FROM subs WHERE user_id = ?", tag.u);
    send(all.map((s) => s.ws), JSON.stringify({ t: "presence", u: tag.u, on: false } satisfies ChatSocketMessage));
  }
}

function nameOf(v: string | null): string {
  try {
    return decodeURIComponent(v ?? "").slice(0, 80);
  } catch {
    return "";
  }
}

function send(list: WebSocket[], body: string): void {
  for (const ws of list) {
    try {
      ws.send(body);
    } catch {
      /* socket already closed */
    }
  }
}

export function hubFor(env: Bindings, orgId: string) {
  return env.LIVE.get(env.LIVE.idFromName(orgId));
}

/** Tell every connected client in the org that an entity changed. Call after each successful write. */
export async function emitLive(env: Bindings, orgId: string, event: Omit<LiveEvent, "at">): Promise<void> {
  const by = event.by ?? liveActor.getStore();
  const payload: LiveEvent = { ...event, ...(by ? { by } : {}), at: new Date().toISOString() };
  await hubFor(env, orgId).fetch("https://live/broadcast", { method: "POST", body: JSON.stringify(payload) });
}

/**
 * Send a chat message or change to the readers of one channel only (docs/adr/0060). `users`
 * names exactly who gets it (a direct message's two people); otherwise the hub's channel lists.
 */
export async function emitChat(env: Bindings, orgId: string, channelId: string, data: ChatSocketMessage, users?: string[]): Promise<void> {
  await hubFor(env, orgId).fetch("https://live/chat", { method: "POST", body: JSON.stringify({ ch: channelId, users, data }) });
}

/** Tell the hub which channels a person reads now (their list changed). */
export async function syncLiveChannels(env: Bindings, orgId: string, user: string, channels: string[]): Promise<void> {
  await hubFor(env, orgId).fetch("https://live/subs", { method: "POST", body: JSON.stringify({ user, channels }) });
}
