import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
// Channels (push, email, text) are tested elsewhere; here only the bell rows matter.
vi.mock("../notifications/channels", () => ({ fanOut: async () => undefined }));
import { testD1 } from "../test/d1";
import { db } from "../db/client";
import type { Bindings } from "../env";
import { goalProgress, setGoal, deleteGoal, type GoalViewer } from "./goals";
import { loadFacts, numbersFrom } from "./numbers";
import { buildPack, packChiefs } from "./pack";
import { loadBoard, setBackupScribe, setRegular } from "./board";
import { dayFacts, draftFrom, mySummary, runDaySummaryDrafts, saveSummary, summariesFor } from "./day-summary";
import { completeCheckIn, openCheckIns, runCheckIns } from "./check-ins";
import { approvedPoints, editSummary, saveDraft, summarizeSheet } from "./preferences";

// Monday Jan 11, 2027 in New York (UTC-5).
const at = (local: string) => new Date(`${local}-05:00`);
const TODAY = "2027-01-11";
const NOW = at("2027-01-11T12:00:00");
const senior: GoalViewer = { orgId: "org_a", userId: "u_sen", role: "senior_chief", divisionIds: null, clientIds: null };
const chief: GoalViewer = { orgId: "org_a", userId: "u_chief", role: "chief_scribe", divisionIds: ["div_1"], clientIds: null };

describe("leadership tools", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  let env: Bindings;
  const run = (sql: string) => t.DB.prepare(sql).run();
  const shift = (id: string, provider: string, scribe: string | null, start: string, extra = "") =>
    run(
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode${extra ? ", opened_at, filled_at" : ""}) VALUES ('${id}', 'org_a', '${provider}', 'site_1', ${scribe ? `'${scribe}'` : "NULL"}, '${start}', '${new Date(Date.parse(start) + 8 * 3_600_000).toISOString()}', '${scribe ? "assigned" : "open"}', 'request'${extra})`,
    );

  beforeAll(async () => {
    t = await testD1();
    env = { DB: t.DB } as Bindings;
    for (const sql of [
      `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
      `INSERT INTO clients (id, org_id, name) VALUES ('cli_1', 'org_a', 'Metro Health')`,
      `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_1', 'org_a', 'North', 'cli_1'), ('div_2', 'org_a', 'South', NULL)`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('u_chief', 'org_a', 'c@w.test', 'Casey Chief', 'chief_scribe'), ('u_chief2', 'org_a', 'd@w.test', 'Dana Chief', 'chief_scribe'), ('u_sen', 'org_a', 's@w.test', 'Sage Senior', 'senior_chief'), ('u_am', 'org_a', 'a@w.test', 'Avery Manager', 'account_manager')`,
      `INSERT INTO manager_divisions (user_id, division_id) VALUES ('u_chief', 'div_1'), ('u_chief2', 'div_2')`,
      `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
      `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_1'), ('prv_2', 'org_a', 'Dr. Park', 'div_1'), ('prv_3', 'org_a', 'Dr. Shaw', 'div_2')`,
      `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_a', 'org_a', 'Ana Alvarez', 'a@s.test', 1), ('scr_b', 'org_a', 'Ben Brown', 'b@s.test', 1), ('scr_c', 'org_a', 'Cleo Cruz', 'c@s.test', 1)`,
      `INSERT INTO scribes (id, org_id, name, work_email, active, solo_from) VALUES ('scr_new', 'org_a', 'Nia New', 'n@s.test', 1, '2027-01-04')`,
      `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_a', 'div_1'), ('scr_b', 'div_1'), ('scr_new', 'div_1'), ('scr_c', 'div_2')`,
    ])
      await run(sql);
    // Ana has worked since December, so no check-ins are due for her.
    await shift("shf_old", "prv_1", "scr_a", "2026-12-01T14:00:00.000Z");
    // Last week (Jan 4-10): Dr. Lin covered after 6 hours open, Dr. Park still open, Dr. Shaw (South) covered.
    await shift("shf_1", "prv_1", "scr_a", "2027-01-05T14:00:00.000Z", `, '2027-01-03T10:00:00.000Z', '2027-01-03T16:00:00.000Z'`);
    await shift("shf_2", "prv_2", null, "2027-01-12T14:00:00.000Z");
    await shift("shf_3", "prv_3", "scr_c", "2027-01-06T14:00:00.000Z");
    await shift("shf_4", "prv_2", null, "2027-01-07T14:00:00.000Z");
    // Nia: a Training Shift before her solo date, then her first solo shift on Jan 4.
    await shift("shf_tr", "prv_1", "scr_new", "2027-01-02T14:00:00.000Z");
    await run(`INSERT INTO training_shifts (shift_id, org_id, trainee_scribe_id, trainer_scribe_id) VALUES ('shf_tr', 'org_a', 'scr_new', 'scr_a')`);
    await shift("shf_n1", "prv_1", "scr_new", "2027-01-04T14:00:00.000Z");
    for (const sql of [
      `INSERT INTO call_outs (id, org_id, scribe_id, shift_id, date, status) VALUES ('cot_1', 'org_a', 'scr_a', 'shf_1', '2027-01-05', 'approved')`,
      `INSERT INTO time_card_corrections (id, org_id, scribe_id, provider_id, site_timezone, work_date, scheduled_start, scheduled_end, clock_in, clock_out, reason, period_start, period_end, late) VALUES ('tcc_1', 'org_a', 'scr_a', 'prv_1', 'America/New_York', '2027-01-05', '09:00', '17:00', '09:10', '17:00', 'forgot', '2026-12-27', '2027-01-09', 1)`,
      `INSERT INTO kudos (id, org_id, scribe_id, from_name, message, created_at) VALUES ('kud_1', 'org_a', 'scr_a', 'Pat Peer', 'Thanks for covering Tuesday!', '2027-01-07T15:00:00.000Z')`,
      `INSERT INTO tasks (id, org_id, title, status, due_date, assigned_to) VALUES ('tsk_1', 'org_a', 'Call Dr. Park''s office', 'open', '2027-01-08', 'u_chief')`,
      `INSERT INTO shift_check_outs (id, org_id, shift_id, scribe_id, issues, created_at) VALUES ('sco_1', 'org_a', 'shf_1', 'scr_a', '["ehr_down"]', '2027-01-05T22:00:00.000Z')`,
      `INSERT INTO client_concerns (id, org_id, client_id, title, raised_on) VALUES ('ccn_1', 'org_a', 'cli_1', 'Notes are slow', '2027-01-05')`,
    ])
      await run(sql);
  }, 60_000);
  afterAll(() => t.dispose?.());

  const bell = (kind: string) => t.DB.prepare("SELECT user_id AS userId, title FROM notifications WHERE kind = ? ORDER BY user_id, title").bind(kind).all<{ userId: string; title: string }>().then((r) => r.results);

  it("counts fill rate, time to fill, call-outs and late corrections per division", async () => {
    const f = await loadFacts(db(t.DB), "org_a", "all", "2027-01-04", "2027-01-10");
    expect(numbersFrom(f, new Set(["div_1"]), "2027-01-04", "2027-01-10")).toEqual({ total: 3, assigned: 2, fillRate: 2 / 3, timeToFill: 6, lateCorrections: 1, callOuts: 1 });
    expect(numbersFrom(f, new Set(["div_2"]), "2027-01-04", "2027-01-10")).toMatchObject({ total: 1, assigned: 1, fillRate: 1, callOuts: 0 });
  });

  it("sets division goals within scope and reports weekly progress", async () => {
    const d = db(t.DB);
    expect(await setGoal(d, chief, { divisionId: "div_2", metric: "fill_rate", target: 0.9, period: "week" })).toEqual({ ok: false, error: "not_found" });
    const made = await setGoal(d, chief, { divisionId: "div_1", metric: "fill_rate", target: 0.9, period: "week" });
    expect(made.ok).toBe(true);
    // Setting it again changes the target instead of adding a second goal.
    await setGoal(d, senior, { divisionId: "div_1", metric: "fill_rate", target: 0.95, period: "week" });
    await setGoal(d, senior, { divisionId: "div_2", metric: "call_outs", target: 2, period: "month" });
    const mine = await goalProgress(d, chief, TODAY);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ divisionName: "North", metric: "fill_rate", target: 0.95, from: "2027-01-10", status: "no_data", canEdit: true });
    // Last whole week: 2 of 3 filled, well short of 95%.
    expect(mine[0]!.weeks.at(-1)).toEqual({ from: "2027-01-03", actual: 2 / 3, status: "behind" });
    expect((await goalProgress(d, senior, TODAY)).map((g) => [g.divisionName, g.metric, g.status])).toEqual([
      ["North", "fill_rate", "no_data"],
      ["South", "call_outs", "met"],
    ]);
    const south = (await goalProgress(d, senior, TODAY)).find((g) => g.divisionId === "div_2")!;
    expect(await deleteGoal(d, chief, south.id)).toBe(false);
    expect(await deleteGoal(d, senior, south.id)).toBe(true);
  });

  it("builds a chief's weekly check-in pack, worded by AI when it can", async () => {
    const d = db(t.DB);
    expect((await packChiefs(d, senior)).map((c) => c.name)).toEqual(["Casey Chief", "Dana Chief"]);
    expect((await packChiefs(d, chief)).map((c) => c.userId)).toEqual(["u_chief"]);
    expect(await buildPack(d, undefined, chief, "u_chief2", TODAY, NOW)).toBeNull();
    await run(`INSERT INTO check_in_topics (id, org_id, chief_user_id, text, created_by_name) VALUES ('cit_1', 'org_a', 'u_chief', 'Plan for Dr. Park''s open Thursdays', 'Sage Senior')`);
    const pack = (await buildPack(d, undefined, senior, "u_chief", TODAY, NOW))!;
    expect(pack).toMatchObject({
      chief: { id: "u_chief", name: "Casey Chief" },
      divisions: [{ id: "div_1", name: "North" }],
      from: "2027-01-04",
      to: "2027-01-10",
      numbers: { total: 3, assigned: 2, callOuts: 1, lateCorrections: 1 },
      overdueTasks: [{ id: "tsk_1", dueDate: "2027-01-08" }],
      wins: [{ scribeName: "Ana Alvarez", from: "Pat Peer", peer: false }],
      topics: [{ id: "cit_1", by: "Sage Senior" }],
      byAi: false,
    });
    expect(pack.summary).toContain("filled 67% of 3 shifts");
    expect(pack.summary).toContain("1 task is overdue");

    const ai = { run: vi.fn(async () => ({ response: "Casey's North division filled two of three shifts last week; Dr. Park still has gaps to plan for." })) };
    const worded = (await buildPack(d, ai, senior, "u_chief", TODAY, NOW))!;
    expect(worded).toMatchObject({ byAi: true, summary: expect.stringContaining("two of three") });
    // The AI sees counts, never thank-you messages or topic text.
    expect(JSON.stringify((ai.run.mock.calls[0] as unknown[])[1])).not.toContain("Thanks for covering");
  });

  it("drafts a chief's end-of-day summary, sends it to the Senior Chief, and shows who hasn't sent", async () => {
    const d = db(t.DB);
    const facts = await dayFacts(d, "org_a", ["div_1"], "2027-01-05");
    expect(facts).toEqual({
      callOuts: [{ scribe: "Ana Alvarez", provider: "Dr. Lin", status: "approved" }],
      filled: 0,
      stillOpen: 0,
      // Dr. Park's Jan 7 shift, two days out.
      openSoon: 1,
      checkOutIssues: [{ scribe: "Ana Alvarez", provider: "Dr. Lin", issues: ["ehr_down"], note: null }],
      concerns: [{ client: "Metro Health", title: "Notes are slow" }],
    });
    expect(draftFrom(facts)).toContain("Check-out issues: Ana Alvarez with Dr. Lin, ehr was down.");
    const casey = { userId: "u_chief", name: "Casey Chief", divisionIds: ["div_1"] };
    expect((await mySummary(d, "org_a", casey, "2027-01-05")).id).toBe("new");
    const sent = await saveSummary(env, "org_a", casey, "2027-01-05", "Quiet day. EHR down at North.", true);
    expect(sent).toMatchObject({ status: "sent", body: "Quiet day. EHR down at North." });
    expect(await bell("day_summary")).toEqual([{ userId: "u_sen", title: "Casey Chief's end-of-day summary" }]);
    // Editing it later keeps it sent and tells nobody again.
    await saveSummary(env, "org_a", casey, "2027-01-05", "Quiet day. EHR down at North for an hour.", false);
    expect(await bell("day_summary")).toHaveLength(1);
    const day = await summariesFor(d, "org_a", "2027-01-05", null);
    expect(day.sent.map((s) => [s.chiefName, s.status, s.body])).toEqual([["Casey Chief", "sent", "Quiet day. EHR down at North for an hour."]]);
    expect(day.waiting).toEqual([{ userId: "u_chief2", name: "Dana Chief", drafted: false }]);

    // 5 pm on an office day: a draft for each chief, once.
    expect(await runDaySummaryDrafts(env, at("2027-01-11T16:00:00"))).toBe(0);
    expect(await runDaySummaryDrafts(env, at("2027-01-11T17:05:00"))).toBe(2);
    expect(await runDaySummaryDrafts(env, at("2027-01-11T17:30:00"))).toBe(0);
    expect((await bell("day_summary")).filter((b) => b.title === "Your end-of-day summary is ready").map((b) => b.userId)).toEqual(["u_chief", "u_chief2"]);
  });

  it("makes new scribe check-in Tasks from the first solo shift and saves the note", async () => {
    const d = db(t.DB);
    // Nia's first solo shift was Jan 4: day 1 (Jan 4) and week 1 (Jan 11) are due. Cleo's first was Jan 6.
    expect(await runCheckIns(env, at("2027-01-11T07:00:00"))).toBe(3);
    expect(await runCheckIns(env, at("2027-01-11T08:00:00"))).toBe(0);
    const mine = await openCheckIns(d, { orgId: "org_a", userId: "u_chief", divisionIds: ["div_1"] });
    expect(mine.map((c) => [c.scribe.name, c.milestone, c.dueDate])).toEqual([
      ["Nia New", "day1", "2027-01-04"],
      ["Nia New", "week1", "2027-01-11"],
    ]);
    const task = await t.DB.prepare("SELECT title, assigned_to AS assignedTo, due_date AS dueDate FROM tasks WHERE id = ?").bind(mine[0]!.taskId).first();
    expect(task).toEqual({ title: "Day 1 check-in with Nia New", assignedTo: "u_chief", dueDate: TODAY });
    const u = { orgId: "org_a", userId: "u_chief", name: "Casey Chief", divisionIds: ["div_1"] };
    expect(await completeCheckIn(d, { ...u, userId: "u_chief2", divisionIds: ["div_2"] }, mine[0]!.id, "nope")).toBeNull();
    expect(await completeCheckIn(d, u, mine[0]!.id, "Settling in well, wants more Dr. Lin days.")).toEqual({ scribeId: "scr_new", label: "Day 1 check-in with Nia New" });
    expect(await t.DB.prepare("SELECT body FROM scribe_notes WHERE scribe_id = 'scr_new'").first()).toEqual({ body: "Day 1 check-in: Settling in well, wants more Dr. Lin days." });
    expect(await t.DB.prepare("SELECT status FROM tasks WHERE id = ?").bind(mine[0]!.taskId).first()).toEqual({ status: "done" });
    expect(await openCheckIns(d, u)).toHaveLength(1);
  });

  it("summarizes a preference sheet in 5 points, and scribes only see approved ones", async () => {
    const ai = { run: vi.fn(async () => ({ response: "Here are the points:\n1. Use the SOAP template.\n2. Patient SSN 123-45-6789 goes first.\n3. Dictate the plan last.\n4. Keep HPI short.\n5. Pend orders, never sign.\n6. Ask before adding ROS." })) };
    const s = await summarizeSheet(ai, "Dr. Lin", "Long sheet text");
    expect(s).toEqual({ byAi: true, points: ["Use the SOAP template.", "Dictate the plan last.", "Keep HPI short.", "Pend orders, never sign.", "Ask before adding ROS."] });
    const plain = await summarizeSheet(undefined, "Dr. Lin", "Charts in Epic using SOAP.\nNo scribing of sensitive exams.\nShort HPI please.");
    expect(plain).toEqual({ byAi: false, points: ["Charts in Epic using SOAP.", "No scribing of sensitive exams.", "Short HPI please."] });

    const d = db(t.DB);
    await saveDraft(d, "org_a", "prv_1", { points: s.points, byAi: true, source: "text", documentId: null, fileName: null });
    expect(await approvedPoints(d, "org_a", "prv_1")).toBeUndefined();
    const ok = await editSummary(d, "org_a", "prv_1", s.points.slice(0, 4), true, { userId: "u_chief", name: "Casey Chief" });
    expect(ok).toMatchObject({ status: "approved", approvedBy: "Casey Chief", points: s.points.slice(0, 4) });
    expect(await approvedPoints(d, "org_a", "prv_1")).toEqual(s.points.slice(0, 4));
    // Editing without approving puts it back to draft until a chief approves again.
    await editSummary(d, "org_a", "prv_1", ["Only this."], false, { userId: "u_chief", name: "Casey Chief" });
    expect(await approvedPoints(d, "org_a", "prv_1")).toBeUndefined();
  });

  // Last: changing a regular scribe regenerates future Shifts, which would change the numbers above.
  it("shows the regular scribe board and changes a regular through the regular schedules", async () => {
    const d = db(t.DB);
    await run(`INSERT INTO weekly_patterns (id, org_id, provider_id, site_id, weekdays, start_time, end_time, scribe_id, valid_from) VALUES ('pat_1', 'org_a', 'prv_1', 'site_1', '[2]', '09:00', '17:00', 'scr_a', '2027-01-01')`);
    const board = await loadBoard(d, { orgId: "org_a", divisionIds: ["div_1"] }, ["prv_1", "prv_2"], TODAY, NOW.toISOString());
    expect(board.providers.map((p) => [p.name, p.regular?.name ?? null, p.trained.map((x) => x.name), p.flags])).toEqual([
      ["Dr. Park", null, [], ["no_backup", "one_trained"]],
      ["Dr. Lin", "Ana Alvarez", ["Ana Alvarez", "Nia New"], ["no_backup"]],
    ]);
    expect(board.divisions).toEqual([{ id: "div_1", name: "North" }]);
    expect(board.scribes.find((s) => s.id === "scr_new")).toEqual({ id: "scr_new", name: "Nia New", divisionIds: ["div_1"], inTraining: false });

    expect(await setRegular(d, "org_a", "prv_2", "scr_b", TODAY)).toEqual({ ok: false, error: "no_patterns" });
    const res = await setRegular(d, "org_a", "prv_1", "scr_b", TODAY);
    expect(res).toMatchObject({ ok: true, changed: 1 });
    expect(await t.DB.prepare("SELECT scribe_id AS s FROM weekly_patterns WHERE id = 'pat_1'").first()).toEqual({ s: "scr_b" });
    expect(await setBackupScribe(d, "org_a", "prv_1", "scr_a", "u_sen")).toBe(true);
    const after = await loadBoard(d, { orgId: "org_a", divisionIds: ["div_1"] }, ["prv_1"], TODAY, NOW.toISOString());
    expect(after.providers[0]).toMatchObject({ regular: { name: "Ben Brown" }, backup: { name: "Ana Alvarez" }, flags: [] });
    // Making the backup the regular clears the backup.
    await setRegular(d, "org_a", "prv_1", "scr_a", TODAY);
    expect((await loadBoard(d, { orgId: "org_a", divisionIds: ["div_1"] }, ["prv_1"], TODAY, NOW.toISOString())).providers[0]!.backup).toBeNull();
  });
});
