import { DurableObject } from "cloudflare:workers";
import type { LiveEvent } from "@scribe-ops/shared";
import type { Bindings } from "../env";
import { liveActor } from "./actor";

/**
 * One LiveHub per org. Clients connect over WebSocket (hibernation API, so
 * idle sockets cost nothing); the API POSTs LiveEvents to /broadcast after writes.
 */
export class LiveHub extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    // Keep-alive pings are answered by Cloudflare without waking the hub, so they cost nothing
    // (audit 2026-12-19, docs/adr/0053). webSocketMessage stays as a fallback.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/broadcast" && req.method === "POST") {
      const body = await req.text();
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(body);
        } catch {
          /* socket already closed */
        }
      }
      return new Response(null, { status: 204 });
    }
    if (req.headers.get("upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("not found", { status: 404 });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") ws.send("pong");
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(code, "closing");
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

