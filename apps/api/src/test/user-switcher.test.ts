/**
 * User type switcher (View as, docs/adr/0021): it exists only where USER_SWITCHER=1 (local and
 * staging). On the live site the view-as header is ignored and its routes answer 404; where it is
 * on, a senior manager acts as the other person, writes included.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VIEW_AS_HEADER } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "./d1";

let t: Awaited<ReturnType<typeof testD1>>;
let live: Bindings;
let local: Bindings;
const token = "test-token-user-switcher";
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

beforeAll(async () => {
  t = await testD1();
  live = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  local = { ...live, USER_SWITCHER: "1" };
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" });
  for (const line of seed.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
  await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), "usr_admin", Date.now() + 86_400_000, Date.now()).run();
}, 120_000);
afterAll(() => t?.dispose());

async function call(env: Bindings, method: string, path: string, body?: unknown) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json", [VIEW_AS_HEADER]: "usr_chief" };
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
  return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

describe("user type switcher", () => {
  it("doesn't exist on the live site", async () => {
    const me = await call(live, "GET", "/me");
    expect(me.json?.userId).toBe("usr_admin");
    expect(me.json?.viewAsBy).toBeUndefined();
    expect(me.json?.userSwitcher).toBeUndefined();
    expect((await call(live, "GET", "/admin-tools/view-as/targets")).status).toBe(404);
    expect((await call(live, "POST", "/admin-tools/view-as/usr_chief")).status).toBe(404);
  });

  it("acts as the other person where it's on, writes included", async () => {
    const me = await call(local, "GET", "/me");
    expect(me.json?.userId).toBe("usr_chief");
    expect(me.json?.viewAsBy).toEqual({ userId: "usr_admin", name: "Demo Senior Chief" });
    expect(me.json?.userSwitcher).toBe(true);
    const task = await call(local, "POST", "/tasks", { title: "Made while acting as the chief" });
    expect(task.status).toBeLessThan(300);
    // The Activity Log is written after the response (waitUntil): give it a moment.
    let row: { actor_user_id: string; actor_name: string } | null = null;
    for (let i = 0; i < 20 && !row; i++) {
      row = await t.DB.prepare("SELECT actor_user_id, actor_name FROM activity_log WHERE action = 'task.create' LIMIT 1").first<{ actor_user_id: string; actor_name: string }>();
      if (!row) await new Promise((r) => setTimeout(r, 50));
    }
    expect(row?.actor_user_id).toBe("usr_chief");
    expect(row?.actor_name).toContain("Demo Senior Chief acting as them");
  });
});
