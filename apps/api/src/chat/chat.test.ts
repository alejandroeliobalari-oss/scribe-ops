import { vi } from "vitest";
const liveSent = vi.hoisted(() => ({ chat: [] as { ch: string; data: { t: string; m?: { seq: number; mine: boolean; body: string | null; parentId?: string | null }; root?: { id: string; replyCount: number; followers: string[] }; id?: string; p?: Record<string, unknown> }; users?: string[] }[], subs: [] as { user: string; channels: string[] }[] }));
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
import { postShiftCard } from "./cards";
import { liveChannelIds } from "./service";
import { db } from "../db/client";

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

describe("chat", () => {
  it("gives everyone Main and Announcements, and scribes only their Home Divisions", async () => {
    const sam = await channels("sam", "/portal/chat");
    expect(sam.map((c) => c.name)).toEqual(["Announcements", "Main chat", "North"]);
    expect(sam.find((c) => c.kind === "announcements")!.canPost).toBe(false);
    expect(sam.find((c) => c.kind === "everyone")!.canPost).toBe(true);
    expect((await channels("kim")).map((c) => c.name)).toEqual(["Announcements", "Main chat", "South"]);
    expect((await channels("north")).filter((c) => c.kind === "division").map((c) => c.name)).toEqual(["North"]);
    expect((await channels("senior")).filter((c) => c.kind === "division").map((c) => c.name)).toEqual(["North", "South"]);
  });

  it("keeps another division's channel private", async () => {
    const south = (await channels("senior")).find((c) => c.name === "South")!;
    expect((await call("sam", "GET", `/portal/chat/channels/${south.id}/messages`)).status).toBe(404);
    expect((await call("sam", "POST", `/portal/chat/channels/${south.id}/messages`, { body: "hi" })).status).toBe(404);
    expect((await call("north", "GET", `/chat/channels/${south.id}/messages`)).status).toBe(404);
  });

  it("lets only managers post Announcements, and alerts everyone each time", async () => {
    const ann = (await channels("senior")).find((c) => c.kind === "announcements")!;
    expect((await call("sam", "POST", `/portal/chat/channels/${ann.id}/messages`, { body: "Hello" })).status).toBe(403);
    expect((await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "Holiday party Friday" })).status).toBe(201);
    expect((await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "Bring snacks" })).status).toBe(201);
    expect((await chatNotes("usr_sam")).filter((n) => n.title.startsWith("Announcement"))).toHaveLength(2);
  });

  it("alerts once per channel until it's read, then again", async () => {
    const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
    await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Anyone free Tuesday?" });
    await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Morning shift" });
    const mainAlerts = () => chatNotes("usr_kim").then((n) => n.filter((x) => x.title === "New messages in Main chat"));
    expect(await mainAlerts()).toHaveLength(1);
    expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(2);
    await call("kim", "POST", `/portal/chat/channels/${main.id}/read`);
    expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(0);
    expect((await mainAlerts()).every((n) => n.read_at)).toBe(true);
    await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Still need someone" });
    expect(await mainAlerts()).toHaveLength(2);
  });

  it("refuses patient information", async () => {
    const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
    const res = await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Pt John Smith DOB 01/02/1960 MRN 1234567" });
    expect(res.status).toBe(422);
  });

  it("sends direct messages only to the two people", async () => {
    const people = (await call("sam", "GET", "/portal/chat/people?q=tay")).json as { userId: string }[];
    expect(people.map((p) => p.userId)).toEqual(["usr_kim"]);
    expect((await call("sam", "POST", "/portal/chat/direct", { userId: "usr_other" })).status).toBe(404);
    const { id } = (await call("sam", "POST", "/portal/chat/direct", { userId: "usr_kim" })).json;
    expect((await call("sam", "POST", "/portal/chat/direct", { userId: "usr_kim" })).json.id).toBe(id);
    await call("sam", "POST", `/portal/chat/channels/${id}/messages`, { body: "Can you swap Friday?" });
    expect((await channels("kim")).find((c) => c.id === id)!.name).toBe("Sam Rivera");
    expect((await chatNotes("usr_kim")).some((n) => n.title === "Message from Sam Rivera" && n.body === "Can you swap Friday?")).toBe(true);
    expect((await call("senior", "GET", `/chat/channels/${id}/messages`)).status).toBe(404);
    expect((await channels("senior")).some((c) => c.id === id)).toBe(false);
  });

  it("lets managers make topic channels, pin, and remove anyone's message", async () => {
    expect((await call("sam", "POST", "/portal/chat/channels", { name: "Tech support" })).status).toBe(403);
    const made = await call("senior", "POST", "/chat/channels", { name: "Tech support", description: "Ask about Epic and logins" });
    expect(made.status).toBe(201);
    const tech = made.json.id as string;
    const posted = await call("sam", "POST", `/portal/chat/channels/${tech}/messages`, { body: "Epic keeps logging me out" });
    expect(posted.status).toBe(201);
    const reply = await call("north", "POST", `/chat/channels/${tech}/messages`, { body: "Clear the cache, then sign in again." });
    expect((await call("sam", "PUT", `/portal/chat/messages/${reply.json.id}/pin`, { pinned: true })).status).toBe(403);
    expect((await call("north", "PUT", `/chat/messages/${reply.json.id}/pin`, { pinned: true })).status).toBe(200);
    expect((await call("sam", "GET", `/portal/chat/channels/${tech}/pinned`)).json.map((m: { body: string }) => m.body)).toEqual(["Clear the cache, then sign in again."]);
    expect((await channels("sam", "/portal/chat")).find((c) => c.id === tech)!.pinned).toBe(1);
    // Scribes can't remove other people's words; managers can.
    expect((await call("kim", "DELETE", `/portal/chat/messages/${posted.json.id}`)).status).toBe(403);
    expect((await call("north", "DELETE", `/chat/messages/${posted.json.id}`)).status).toBe(204);
    const page = (await call("sam", "GET", `/portal/chat/channels/${tech}/messages`)).json;
    expect(page.messages[0]).toMatchObject({ body: null, removedBy: "manager" });
    // Managers-only topic channel.
    await call("senior", "PATCH", `/chat/channels/${tech}`, { name: "Tech support", managersOnly: true });
    expect((await call("sam", "POST", `/portal/chat/channels/${tech}/messages`, { body: "?" })).status).toBe(403);
    expect((await call("senior", "DELETE", `/chat/channels/${tech}`)).status).toBe(204);
    expect((await channels("sam", "/portal/chat")).some((c) => c.id === tech)).toBe(false);
  });

  it("posts open shifts in the Main chat once, and shows where each card stands", async () => {
    expect(await postShiftCard(env, "org_a", "shf_open")).toBe(true);
    expect(await postShiftCard(env, "org_a", "shf_open")).toBe(false); // same opening: no second card
    expect(await postShiftCard(env, "org_a", "shf_far")).toBe(false); // too far out
    expect(await postShiftCard(env, "org_a", "shf_kim")).toBe(false); // assigned, not posted
    const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
    const card = () => call("sam", "GET", `/portal/chat/channels/${main.id}/messages`).then((r) => r.json.messages.at(-1));
    expect(await card()).toMatchObject({ authorRole: "system", shift: { id: "shf_open", state: "open", providerName: "Dr. Lin" } });
    await t.DB.prepare("UPDATE shifts SET status = 'assigned', scribe_id = 'scr_sam' WHERE id = 'shf_open'").run();
    expect((await card()).shift).toMatchObject({ state: "filled", mine: true });
  });

  it("lets a scribe share their own posted shift, but not someone else's", async () => {
    const main = (await channels("kim")).find((c) => c.kind === "everyone")!;
    expect((await call("kim", "POST", `/portal/chat/channels/${main.id}/messages`, { shiftId: "shf_kim" })).status).toBe(409);
    await t.DB.prepare(`UPDATE shifts SET posted_at = '${new Date().toISOString()}' WHERE id = 'shf_kim'`).run();
    const shareable = (await call("kim", "GET", `/portal/chat/channels/${main.id}/shareable`)).json as { id: string }[];
    expect(shareable.map((s) => s.id)).toContain("shf_kim");
    const res = await call("kim", "POST", `/portal/chat/channels/${main.id}/messages`, { body: "Anyone want my Thursday?", shiftId: "shf_kim" });
    expect(res.status).toBe(201);
    expect(res.json.shift).toMatchObject({ state: "posted", postedByName: "Taylor Kim", mine: true });
    expect((await call("sam", "POST", `/portal/chat/channels/${main.id}/messages`, { shiftId: "shf_kim" })).status).toBe(409);
  });

  it("snoozes a chat for a while, lets @mentions through, and wakes up by itself (inbox #53)", async () => {
    const ann = (await channels("senior")).find((c) => c.kind === "announcements")!;
    const annAlerts = async () => (await chatNotes("usr_kim")).filter((n) => n.title.startsWith("Announcement")).length;
    const mentions = async () =>
      (await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_kim' AND kind = 'mention'").all<{ title: string }>()).results.length;
    const view = async () => (await call("kim", "GET", "/portal/chat/channels")).json.find((c: { id: string }) => c.id === ann.id);

    expect((await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, { snooze: "8h" })).status).toBe(200);
    const snoozed = await view();
    expect(snoozed).toMatchObject({ muted: true, mentionsThrough: true });
    const hours = (Date.parse(snoozed.snoozedUntil) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(7.9);
    expect(hours).toBeLessThanOrEqual(8);

    const before = await annAlerts();
    await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "Parking lot closed today" });
    expect(await annAlerts()).toBe(before);

    // Scribes can be @mentioned in chat, and a mention comes through the snooze.
    const people = (await call("sam", "GET", `/portal/chat/channels/${ann.id}/mentionable`)).json as { name: string }[];
    expect(people.map((p) => p.name)).toEqual(expect.arrayContaining(["Taylor Kim", "Chief North"]));
    expect(people.map((p) => p.name)).not.toContain("Sam Rivera");
    await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "@Taylor Kim can you cover the front desk?" });
    expect(await mentions()).toBe(1);
    expect(await annAlerts()).toBe(before);

    // "Still alert me when I'm @mentioned" off: a mention stays quiet too.
    await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, { mentions: false });
    expect(await view()).toMatchObject({ muted: true, mentionsThrough: false });
    await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "@Taylor Kim one more thing" });
    expect(await mentions()).toBe(1);

    // When the time runs out, alerts are back on with no job.
    await t.DB.prepare("UPDATE chat_reads SET snoozed_until = ? WHERE user_id = 'usr_kim' AND channel_id = ?").bind(new Date(Date.now() - 60_000).toISOString(), ann.id).run();
    expect(await view()).toMatchObject({ muted: false, snoozedUntil: null });
    await call("north", "POST", `/chat/channels/${ann.id}/messages`, { body: "Party moved to 5 PM" });
    expect(await annAlerts()).toBe(before + 1);

    // "Always", the older { muted } form, and turning alerts back on.
    await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, { snooze: "always" });
    expect(await view()).toMatchObject({ muted: true, snoozedUntil: null });
    await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, { muted: false });
    expect(await view()).toMatchObject({ muted: false });
    expect((await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, {})).status).toBe(400);
    await call("kim", "PUT", `/portal/chat/channels/${ann.id}/mute`, { mentions: true });
  });

  it("snoozes every chat at once, keeping chats snoozed for good (inbox #53)", async () => {
    const list = async () => (await call("sam", "GET", "/portal/chat/channels")).json as { id: string; kind: string; muted: boolean; snoozedUntil: string | null }[];
    const main = (await list()).find((c) => c.kind === "everyone")!;
    await call("sam", "PUT", `/portal/chat/channels/${main.id}/mute`, { snooze: "always" });
    const res = await call("sam", "PUT", "/portal/chat/snooze-all", { snooze: "1h" });
    expect(res.status).toBe(200);
    const after = await list();
    expect(after.every((c) => c.muted)).toBe(true);
    expect(after.find((c) => c.id === main.id)!.snoozedUntil).toBeNull();
    expect(after.filter((c) => c.id !== main.id).every((c) => c.snoozedUntil)).toBe(true);
    await call("sam", "PUT", "/portal/chat/snooze-all", { snooze: "off" });
    const off = await list();
    expect(off.find((c) => c.id === main.id)!.muted).toBe(true);
    expect(off.filter((c) => c.id !== main.id).every((c) => !c.muted)).toBe(true);
    expect((await call("sam", "PUT", "/portal/chat/snooze-all", { snooze: "always" })).status).toBe(400);
  });

  describe("realtime (docs/adr/0060)", () => {
    const post = (who: keyof typeof WHO, ch: string, body: string, sendKey?: string) =>
      call(who, "POST", `${who === "sam" || who === "kim" ? "/portal/chat" : "/chat"}/channels/${ch}/messages`, { body, ...(sendKey ? { sendKey } : {}) });

    it("numbers messages per channel and sends the message itself to the channel's readers", async () => {
      const north = (await channels("sam", "/portal/chat")).find((c) => c.kind === "division")!;
      liveSent.chat.length = 0;
      const a = await post("sam", north.id, "First");
      const b = await post("north", north.id, "Second");
      expect(b.json.seq).toBe(a.json.seq + 1);
      const pushed = liveSent.chat.filter((x) => x.ch === north.id);
      expect(pushed.map((x) => x.data.t)).toEqual(["chat.msg", "chat.msg"]);
      expect(pushed[1]!.data.m).toMatchObject({ seq: b.json.seq, body: "Second", mine: false });
      expect(pushed[1]!.users).toBeUndefined(); // the hub's channel lists decide who gets it
    });

    it("sends a direct message to exactly its two people", async () => {
      const { id } = (await call("sam", "POST", "/portal/chat/direct", { userId: "usr_kim" })).json;
      liveSent.chat.length = 0;
      await post("sam", id, "Lunch?");
      expect(liveSent.chat[0]!.users?.sort()).toEqual(["usr_kim", "usr_sam"]);
      // Nobody else's live list has it.
      expect(await liveChannelIds(db(env.DB), { userId: "usr_senior", orgId: "org_a", role: "senior_chief", name: "Senior" } as never)).not.toContain(id);
    });

    it("saves a retried send once (same send key)", async () => {
      const main = (await channels("kim")).find((c) => c.kind === "everyone")!;
      const first = await post("kim", main.id, "On my way", "key-aaaaaaaa");
      const again = await post("kim", main.id, "On my way", "key-aaaaaaaa");
      expect(again.json.id).toBe(first.json.id);
      expect(again.json.sendKey).toBe("key-aaaaaaaa");
      const page = (await call("kim", "GET", `/portal/chat/channels/${main.id}/messages`)).json;
      expect(page.messages.filter((m: { body: string }) => m.body === "On my way")).toHaveLength(1);
      // Someone else's same key is their own send.
      expect((await post("sam", main.id, "Me too", "key-aaaaaaaa")).json.id).not.toBe(first.json.id);
    });

    it("catches up with ?after= and keeps the read place by number", async () => {
      const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
      await call("kim", "POST", `/portal/chat/channels/${main.id}/read`);
      const from = (await channels("kim")).find((c) => c.id === main.id)!;
      expect(from).toMatchObject({ unread: 0 });
      const lastSeq = (from as unknown as { lastSeq: number }).lastSeq;
      await post("sam", main.id, "One");
      await post("sam", main.id, "Two");
      const after = (await call("kim", "GET", `/portal/chat/channels/${main.id}/messages?after=${lastSeq}`)).json;
      expect(after.messages.map((m: { body: string }) => m.body)).toEqual(["One", "Two"]);
      expect(after.more).toBe(false);
      expect((await call("kim", "GET", `/portal/chat/channels/${main.id}/messages?after=-1`)).status).toBe(400);
      const view = (await channels("kim")).find((c) => c.id === main.id)! as unknown as { unread: number; lastReadSeq: number; lastSeq: number };
      expect(view).toMatchObject({ unread: 2, lastReadSeq: lastSeq, lastSeq: lastSeq + 2 });
      // Read up to "One" only, then all, then mark unread from "Two".
      await call("kim", "POST", `/portal/chat/channels/${main.id}/read`, { seq: lastSeq + 1 });
      expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(1);
      await call("kim", "POST", `/portal/chat/channels/${main.id}/read`);
      expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(0);
      // Reading never moves back.
      await call("kim", "POST", `/portal/chat/channels/${main.id}/read`, { seq: 1 });
      expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(0);
      await call("kim", "POST", `/portal/chat/channels/${main.id}/unread`, { seq: lastSeq + 2 });
      expect((await channels("kim")).find((c) => c.id === main.id)!.unread).toBe(1);
    });

    it("tells a pin or removal to the channel's readers only, and resyncs a person's list", async () => {
      const main = (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;
      const m = await post("sam", main.id, "Oops");
      liveSent.chat.length = 0;
      await call("sam", "DELETE", `/portal/chat/messages/${m.json.id}`);
      // A plain removal goes as a patch to that one message (docs/adr/0061).
      expect(liveSent.chat).toEqual([{ ch: main.id, data: { t: "chat.upd", ch: main.id, id: m.json.id, p: { body: null, editedAt: null, removedBy: "author", reactions: [] } }, users: undefined }]);
      liveSent.subs.length = 0;
      expect((await call("sam", "POST", "/portal/chat/live-sync")).status).toBe(200);
      expect(liveSent.subs[0]).toMatchObject({ user: "usr_sam" });
      expect(liveSent.subs[0]!.channels).toContain(main.id);
    });
  });

  describe("threads, reactions and editing (docs/adr/0061)", () => {
    const base = (who: keyof typeof WHO) => (who === "sam" || who === "kim" ? "/portal/chat" : "/chat");
    const post = (who: keyof typeof WHO, ch: string, body: string, parentId?: string) =>
      call(who, "POST", `${base(who)}/channels/${ch}/messages`, { body, ...(parentId ? { parentId } : {}) });
    const main = async () => (await channels("sam", "/portal/chat")).find((c) => c.kind === "everyone")!;

    it("keeps replies in the thread: out of the channel list, preview and unread count", async () => {
      const ch = await main();
      await call("kim", "POST", `/portal/chat/channels/${ch.id}/read`);
      const root = (await post("sam", ch.id, "Who can cover Dr. Lin Thursday?")).json;
      await call("kim", "POST", `/portal/chat/channels/${ch.id}/read`);
      liveSent.chat.length = 0;
      const reply = await post("kim", ch.id, "I can take the morning", root.id);
      expect(reply.status).toBe(201);
      expect(reply.json).toMatchObject({ parentId: root.id, body: "I can take the morning" });
      // Live: the reply carries its root's new count and followers.
      const live = liveSent.chat.find((x) => x.data.t === "chat.msg")!;
      expect(live.data.root).toMatchObject({ id: root.id, replyCount: 1 });
      expect(live.data.root!.followers.sort()).toEqual(["usr_kim", "usr_sam"]);
      const page = (await call("sam", "GET", `/portal/chat/channels/${ch.id}/messages`)).json;
      expect(page.messages.some((m: { id: string }) => m.id === reply.json.id)).toBe(false);
      expect(page.messages.find((m: { id: string }) => m.id === root.id)).toMatchObject({ replyCount: 1 });
      const list = (await channels("sam", "/portal/chat")).find((c) => c.id === ch.id)! as unknown as { unread: number; lastMessage: { preview: string } };
      expect(list.lastMessage.preview).toBe("Who can cover Dr. Lin Thursday?");
      expect(list.unread).toBe(0);
      // Catching up by number still brings the reply, so a screen can put it in its thread.
      const after = (await call("sam", "GET", `/portal/chat/channels/${ch.id}/messages?after=${root.seq}`)).json;
      expect(after.messages.map((m: { id: string }) => m.id)).toContain(reply.json.id);
      // The thread itself, and no threads inside threads.
      const thread = (await call("sam", "GET", `/portal/chat/messages/${root.id}/thread`)).json;
      expect(thread.replies.map((m: { body: string }) => m.body)).toEqual(["I can take the morning"]);
      expect(thread.following).toBe(true);
      expect((await post("sam", ch.id, "nested", reply.json.id)).status).toBe(404);
      expect((await call("sam", "POST", `/portal/chat/channels/${ch.id}/messages`, { parentId: root.id, shiftId: "shf_open" })).status).toBe(400);
    });

    it("alerts followers once until they open the thread, and lists it in Threads", async () => {
      const ch = await main();
      // Sam snoozed the Main chat for good earlier; a snoozed chat's threads are quiet too.
      await call("sam", "PUT", `/portal/chat/channels/${ch.id}/mute`, { snooze: "off" });
      const root = (await post("sam", ch.id, "Parking at North Clinic?")).json;
      await post("kim", ch.id, "Garage B", root.id);
      const replyAlerts = () => chatNotes("usr_sam").then((n) => n.filter((x) => x.title === "New reply in a thread in Main chat"));
      expect(await replyAlerts()).toHaveLength(1);
      await post("kim", ch.id, "Level 2 is free", root.id);
      expect(await replyAlerts()).toHaveLength(1);
      const threads = (await call("sam", "GET", "/portal/chat/threads")).json;
      const mine = threads.threads.find((x: { root: { id: string } }) => x.root.id === root.id);
      expect(mine).toMatchObject({ unread: 2, channelName: "Main chat" });
      expect(mine.latest.map((m: { body: string }) => m.body)).toEqual(["Garage B", "Level 2 is free"]);
      expect(threads.unreadThreads).toBeGreaterThan(0);
      await call("sam", "POST", `/portal/chat/messages/${root.id}/thread/read`);
      expect((await call("sam", "GET", "/portal/chat/threads")).json.threads.find((x: { root: { id: string } }) => x.root.id === root.id).unread).toBe(0);
      expect((await replyAlerts()).every((n) => n.read_at)).toBe(true);
      await post("kim", ch.id, "Bring your badge", root.id);
      expect(await replyAlerts()).toHaveLength(2);
      // Stop following: no more alerts, gone from Threads.
      await call("sam", "PUT", `/portal/chat/messages/${root.id}/thread/follow`, { following: false });
      await call("sam", "POST", `/portal/chat/messages/${root.id}/thread/read`);
      await post("kim", ch.id, "Thanks all", root.id);
      expect(await replyAlerts()).toHaveLength(2);
      expect((await call("sam", "GET", "/portal/chat/threads")).json.threads.some((x: { root: { id: string } }) => x.root.id === root.id)).toBe(false);
      // A thread in a channel I can't read isn't mine to see.
      const south = (await channels("senior")).find((c) => c.name === "South")!;
      const hidden = (await post("senior", south.id, "South only")).json;
      expect((await call("sam", "GET", `/portal/chat/messages/${hidden.id}/thread`)).status).toBe(404);
    });

    it("adds and takes away reactions, from a fixed set, and sends them live", async () => {
      const ch = await main();
      const m = (await post("sam", ch.id, "Shift swap done")).json;
      liveSent.chat.length = 0;
      expect((await call("kim", "POST", `/portal/chat/messages/${m.id}/react`, { emoji: "👍", on: true })).status).toBe(200);
      await call("north", "POST", `/chat/messages/${m.id}/react`, { emoji: "👍", on: true });
      await call("north", "POST", `/chat/messages/${m.id}/react`, { emoji: "🎉", on: true });
      expect((await call("kim", "POST", `/portal/chat/messages/${m.id}/react`, { emoji: "<script>", on: true })).status).toBe(400);
      const view = (await call("kim", "GET", `/portal/chat/channels/${ch.id}/messages`)).json.messages.find((x: { id: string }) => x.id === m.id);
      expect(view.reactions).toEqual([
        { emoji: "👍", count: 2, userIds: ["usr_kim", "usr_north"], names: ["Taylor Kim", "Chief North"], mine: true },
        { emoji: "🎉", count: 1, userIds: ["usr_north"], names: ["Chief North"], mine: false },
      ]);
      const last = liveSent.chat.at(-1)!;
      expect(last.data).toMatchObject({ t: "chat.upd", id: m.id });
      expect((last.data.p!.reactions as unknown[]).length).toBe(2);
      await call("kim", "POST", `/portal/chat/messages/${m.id}/react`, { emoji: "👍", on: false });
      const again = (await call("kim", "GET", `/portal/chat/channels/${ch.id}/messages`)).json.messages.find((x: { id: string }) => x.id === m.id);
      expect(again.reactions[0]).toMatchObject({ emoji: "👍", count: 1, mine: false });
      // Scribes can react in Announcements, where they can't post.
      const ann = (await channels("sam", "/portal/chat")).find((c) => c.kind === "announcements")!;
      const news = (await post("north", ann.id, "Party Friday")).json;
      expect((await call("sam", "POST", `/portal/chat/messages/${news.id}/react`, { emoji: "🎉", on: true })).status).toBe(200);
    });

    it("lets people edit only their own words, marked edited", async () => {
      const ch = await main();
      const m = (await post("sam", ch.id, "See you at 8")).json;
      expect((await call("kim", "PATCH", `/portal/chat/messages/${m.id}`, { body: "hacked" })).status).toBe(403);
      expect((await call("north", "PATCH", `/chat/messages/${m.id}`, { body: "manager edit" })).status).toBe(403);
      expect((await call("sam", "PATCH", `/portal/chat/messages/${m.id}`, { body: "Pt John Smith DOB 01/02/1960 MRN 1234567" })).status).toBe(422);
      liveSent.chat.length = 0;
      const ok = await call("sam", "PATCH", `/portal/chat/messages/${m.id}`, { body: "See you at 9" });
      expect(ok.status).toBe(200);
      expect(liveSent.chat[0]!.data).toMatchObject({ t: "chat.upd", id: m.id, p: { body: "See you at 9" } });
      const view = (await call("kim", "GET", `/portal/chat/channels/${ch.id}/messages`)).json.messages.find((x: { id: string }) => x.id === m.id);
      expect(view.body).toBe("See you at 9");
      expect(view.editedAt).toBeTruthy();
      expect((await channels("kim")).find((c) => c.id === ch.id)!).toMatchObject({ lastMessage: { preview: "See you at 9" } });
      await call("sam", "DELETE", `/portal/chat/messages/${m.id}`);
      expect((await call("sam", "PATCH", `/portal/chat/messages/${m.id}`, { body: "back" })).status).toBe(403);
    });

    it("lets managers @channel everyone, snoozed or not; a scribe's @channel is just words", async () => {
      const ch = await main();
      await call("kim", "PUT", `/portal/chat/channels/${ch.id}/mute`, { snooze: "always" });
      const before = (await chatNotes("usr_kim")).length;
      await post("sam", ch.id, "@channel anyone?");
      expect((await chatNotes("usr_kim")).length).toBe(before);
      await post("north", ch.id, "@channel North Clinic closes at noon today");
      const notes = await chatNotes("usr_kim");
      expect(notes.at(-1)).toMatchObject({ title: "Chief North notified everyone in Main chat" });
      // Turned "Still alert me when @mentioned" off: stays quiet.
      await call("kim", "PUT", `/portal/chat/channels/${ch.id}/mute`, { mentions: false });
      await post("north", ch.id, "@here second notice");
      expect((await chatNotes("usr_kim")).length).toBe(notes.length);
      await call("kim", "PUT", `/portal/chat/channels/${ch.id}/mute`, { snooze: "off", mentions: true });
    });

    it("lists chat messages that @mentioned me", async () => {
      const ch = await main();
      await post("north", ch.id, "@Sam Rivera can you check the schedule?");
      const list = (await call("sam", "GET", "/portal/chat/mentions")).json;
      expect(list[0]).toMatchObject({ byName: "Chief North", channelName: "Main chat", excerpt: "@Sam Rivera can you check the schedule?", threadId: null });
    });
  });
});
