import { vi } from "vitest";
const liveSent = vi.hoisted(() => ({ chat: [] as { ch: string; data: { t: string; m?: { seq: number; mine: boolean; body: string | null } }; users?: string[] }[], subs: [] as { user: string; channels: string[] }[] }));
vi.mock("../live/hub", () => ({
  emitLive: async () => undefined,
  emitChat: async (_env: unknown, _org: string, ch: string, data: never, users?: string[]) => void liveSent.chat.push({ ch, data, users }),
  syncLiveChannels: async (_env: unknown, _org: string, user: string, channels: string[]) => void liveSent.subs.push({ user, channels }),
  hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }),
  LiveHub: class {},
}));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", sam: "usr_sam", kim: "usr_kim" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const chatNotes = async (userId: string) =>
  (await t.DB.prepare("SELECT title, body, read_at FROM notifications WHERE user_id = ? AND kind = 'chat_message' ORDER BY created_at").bind(userId).all<{ title: string; body: string; read_at: string | null }>()).results;
type Channel = { id: string; kind: string; name: string; canPost: boolean; canModerate: boolean; unread: number; divisionId: string | null; pinned: number };
const channels = async (who: keyof typeof WHO, base = "/chat") => (await call(who, "GET", `${base}/channels`)).json as Channel[];
const inFuture = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO orgs (id, name) VALUES ('org_b', 'B')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_kim', 'org_a', 'kim@x.test', 'Taylor Kim', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_other', 'org_b', 'o@x.test', 'Other Org', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_n', 'org_a', 'Dr. Lin', 'div_n')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_s', 'org_a', 'Dr. Patel', 'div_s')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1, 'usr_kim')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_n'), ('scr_kim', 'div_s')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_open', 'org_a', 'prv_n', 'site_1', '${inFuture(48)}', '${inFuture(56)}', 'open', '${new Date().toISOString()}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_far', 'org_a', 'prv_n', 'site_1', '${inFuture(24 * 40)}', '${inFuture(24 * 40 + 8)}', 'open', '${new Date().toISOString()}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_kim', 'org_a', 'prv_s', 'site_1', 'scr_kim', '${inFuture(72)}', '${inFuture(80)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

type Hit = { messageId: string; channelId: string; channelName: string; seq: number; authorName: string; snippet: string };
type Results = { hits: Hit[]; more: boolean; inChannel: { id: string; name: string } | null; unknown: string | null };
const search = async (who: keyof typeof WHO, q: string, base = "/chat") => (await call(who, "GET", `${base}/search?q=${encodeURIComponent(q)}`)).json as Results;
const say = async (who: keyof typeof WHO, channelId: string, body: string, base = "/chat") => (await call(who, "POST", `${base}/channels/${channelId}/messages`, { body })).json as { id: string; seq: number };

describe("chat search (docs/adr/0062)", () => {
  let main: Channel, north: Channel, south: Channel;
  beforeAll(async () => {
    const all = await channels("senior");
    main = all.find((c) => c.kind === "everyone")!;
    north = all.find((c) => c.name === "North")!;
    south = all.find((c) => c.name === "South")!;
    await say("sam", main.id, "Can anyone swap my Friday shift?", "/portal/chat");
    await say("kim", main.id, "I'm running late, about 10 minutes", "/portal/chat");
    await say("north", north.id, "North clinic swap board is up");
    await say("senior", south.id, "South only: swap rules changed");
    await say("sam", north.id, "Café closed, bring lunch", "/portal/chat");
  });

  it("finds word starts, newest first, with the words marked", async () => {
    const r = await search("senior", "swa");
    expect(r.hits.map((h) => h.channelName)).toEqual(["South", "North", "Main chat"]);
    expect(r.hits[2]!.snippet).toContain("\u0002swap\u0003");
    expect(r.hits[2]!.seq).toBeGreaterThan(0);
  });

  it("only looks in chats the person can open", async () => {
    expect((await search("sam", "swap", "/portal/chat")).hits.map((h) => h.channelName)).toEqual(["North", "Main chat"]);
    expect((await search("kim", "swap", "/portal/chat")).hits.map((h) => h.channelName)).toEqual(["South", "Main chat"]);
    // in: a chat I can't open is unknown, not a way around the wall.
    expect((await search("sam", "swap in:#south", "/portal/chat")).unknown).toBe("in");
  });

  it("filters by chat and person, and matches phrases and accents", async () => {
    const r = await search("senior", "in:#main-chat swap");
    expect(r.inChannel?.name).toBe("Main chat");
    expect(r.hits).toHaveLength(1);
    expect((await search("senior", "from:@kim")).hits.map((h) => h.authorName)).toEqual(["Taylor Kim"]);
    expect((await search("sam", "from:me swap", "/portal/chat")).hits.map((h) => h.channelName)).toEqual(["Main chat"]);
    expect((await search("senior", '"running late"')).hits).toHaveLength(1);
    expect((await search("senior", '"late running"')).hits).toHaveLength(0);
    expect((await search("senior", "cafe")).hits).toHaveLength(1);
    expect((await search("senior", "*** ((")).hits).toHaveLength(0);
  });

  it("drops removed messages and finds edited words", async () => {
    const m = await say("north", north.id, "Parking garage code is 4411");
    expect((await search("senior", "garage")).hits).toHaveLength(1);
    expect((await call("north", "DELETE", `/chat/messages/${m.id}`)).status).toBe(204);
    expect((await search("senior", "garage")).hits).toHaveLength(0);
    const kept = await say("north", north.id, "Old words");
    await t.DB.prepare("UPDATE chat_messages SET body = 'Brand new words' WHERE id = ?").bind(kept.id).run();
    expect((await search("senior", "old words")).hits).toHaveLength(0);
    expect((await search("senior", "brand")).hits.map((h) => h.messageId)).toEqual([kept.id]);
  });

  it("never returns another org's messages", async () => {
    await t.DB.prepare("INSERT INTO chat_channels (id, org_id, kind, name) VALUES ('chc_other', 'org_b', 'everyone', 'Main chat')").run();
    await t.DB.prepare("INSERT INTO chat_messages (id, org_id, channel_id, author_name, author_role, body, seq) VALUES ('chm_other', 'org_b', 'chc_other', 'Other', 'scribe', 'swap secret', 1)").run();
    expect((await search("senior", "secret")).hits).toHaveLength(0);
  });
});
