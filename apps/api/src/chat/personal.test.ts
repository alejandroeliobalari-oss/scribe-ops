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

describe("chat drafts, saved and sent (docs/adr/0063)", () => {
  it("keeps a draft for my other devices, private to me, and drops it once sent", async () => {
    const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
    const put = await call("sam", "PUT", `/portal/chat/channels/${main.id}/draft`, { body: "Can someone take **Tuesday**" });
    expect(put.status).toBe(200);
    expect(put.json.updatedAt).toBeTruthy();
    expect((await call("sam", "GET", "/portal/chat/drafts")).json).toEqual([{ channelId: main.id, body: "Can someone take **Tuesday**", updatedAt: put.json.updatedAt }]);
    expect((await call("kim", "GET", "/portal/chat/drafts")).json).toEqual([]);
    expect((await call("senior", "GET", "/chat/drafts")).json).toEqual([]);
    // Patient information is never stored, not even as a draft.
    expect((await call("sam", "PUT", `/portal/chat/channels/${main.id}/draft`, { body: "Pt John Smith DOB 01/02/1960 MRN 1234567" })).status).toBe(422);
    expect((await call("sam", "GET", "/portal/chat/drafts")).json).toHaveLength(1);
    await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Can someone take **Tuesday**" });
    expect((await call("sam", "GET", "/portal/chat/drafts")).json).toEqual([]);
    // Empty text removes it.
    await call("sam", "PUT", `/portal/chat/channels/${main.id}/draft`, { body: "x" });
    await call("sam", "PUT", `/portal/chat/channels/${main.id}/draft`, { body: "" });
    expect((await call("sam", "GET", "/portal/chat/drafts")).json).toEqual([]);
  });

  it("refuses a draft in a chat I can't read", async () => {
    const south = (await channels("senior")).find((c) => c.name === "South")!;
    expect((await call("sam", "PUT", `/portal/chat/channels/${south.id}/draft`, { body: "hi" })).status).toBe(404);
  });

  it("saves messages for later, only for me, and shows the preview without marks", async () => {
    const main = (await channels("kim")).find((c) => c.kind === "everyone")!;
    const posted = await call("kim", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Badge code is _on the board_" });
    expect((await channels("sam", "/portal/chat")).find((c) => c.id === main.id)).toBeTruthy();
    const list = (await call("sam", "GET", "/portal/chat/channels")).json as { id: string; lastMessage: { preview: string } }[];
    expect(list.find((c) => c.id === main.id)!.lastMessage.preview).toBe("Badge code is on the board");
    expect((await call("sam", "PUT", `/portal/chat/messages/${posted.json.id}/save`, { saved: true })).status).toBe(200);
    // Twice is fine.
    expect((await call("sam", "PUT", `/portal/chat/messages/${posted.json.id}/save`, { saved: true })).status).toBe(200);
    const saved = (await call("sam", "GET", "/portal/chat/saved")).json as { message: { id: string; saved: boolean }; channel: { id: string } }[];
    expect(saved.map((s) => [s.message.id, s.message.saved, s.channel.id])).toEqual([[posted.json.id, true, main.id]]);
    expect((await call("kim", "GET", "/portal/chat/saved")).json).toEqual([]);
    const page = (await call("sam", "GET", `/portal/chat/channels/${main.id}/messages`)).json as { messages: { id: string; saved: boolean }[] };
    expect(page.messages.find((m) => m.id === posted.json.id)!.saved).toBe(true);
    expect((await call("kim", "GET", `/portal/chat/channels/${main.id}/messages`)).json.messages.find((m: { id: string }) => m.id === posted.json.id).saved).toBe(false);
    await call("sam", "PUT", `/portal/chat/messages/${posted.json.id}/save`, { saved: false });
    expect((await call("sam", "GET", "/portal/chat/saved")).json).toEqual([]);
  });

  it("won't save a message from a chat I can't read", async () => {
    const south = (await channels("senior")).find((c) => c.name === "South")!;
    const posted = await call("kim", "POST", `/portal/chat/channels/${south.id}/messages`, { body: "South only" });
    expect(posted.status).toBe(201);
    expect((await call("sam", "PUT", `/portal/chat/messages/${posted.json.id}/save`, { saved: true })).status).toBe(404);
  });

  it("lists what I sent, newest first, without removed ones", async () => {
    const main = (await channels("north")).find((c) => c.kind === "everyone")!;
    const a = await call("north", "POST", `/chat/channels/${main.id}/messages`, { body: "first" });
    await new Promise((r) => setTimeout(r, 5));
    const b = await call("north", "POST", `/chat/channels/${main.id}/messages`, { body: "second" });
    await new Promise((r) => setTimeout(r, 5));
    const c = await call("north", "POST", `/chat/channels/${main.id}/messages`, { body: "oops" });
    await call("north", "DELETE", `/chat/messages/${c.json.id}`);
    const sent = (await call("north", "GET", "/chat/sent")).json as { items: { message: { id: string; mine: boolean }; channel: { name: string } }[]; before: string | null };
    const ids = sent.items.map((i) => i.message.id);
    expect(ids.indexOf(b.json.id)).toBeLessThan(ids.indexOf(a.json.id));
    expect(ids).not.toContain(c.json.id);
    expect(sent.items.every((i) => i.message.mine)).toBe(true);
    expect(sent.items[0]!.channel.name).toBe("Main chat");
    expect((await call("north", "GET", "/chat/sent?before=nope")).status).toBe(400);
  });
});
