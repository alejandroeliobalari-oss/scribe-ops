/** Jobs for many companies (docs/adr/0069): slices with a cursor, and the heartbeat records them. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null) }) }));
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { job } from "./heartbeat";
import { nextSlice, orgsForRun, orgsPerRun } from "./org-batch";

describe("nextSlice", () => {
  const ids = ["a", "b", "c", "d", "e"];
  it("takes every company while they fit", () => expect(nextSlice(ids, "c", 5)).toEqual(ids));
  it("starts at the beginning with no cursor", () => expect(nextSlice(ids, null, 2)).toEqual(["a", "b"]));
  it("continues after the cursor", () => expect(nextSlice(ids, "b", 2)).toEqual(["c", "d"]));
  it("wraps around at the end", () => expect(nextSlice(ids, "d", 2)).toEqual(["e", "a"]));
  it("starts again when the cursor's company is gone", () => expect(nextSlice(ids, "zz", 2)).toEqual(["a", "b"]));
  it("reads the per-run size from the environment", () => {
    expect(orgsPerRun({})).toBe(25);
    expect(orgsPerRun({ JOB_ORGS_PER_RUN: "3" })).toBe(3);
    expect(orgsPerRun({ JOB_ORGS_PER_RUN: "nonsense" })).toBe(25);
  });
});

describe("orgsForRun", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  let env: Bindings;
  beforeAll(async () => {
    t = await testD1();
    env = { DB: t.DB, JOB_ORGS_PER_RUN: "2" } as unknown as Bindings;
    for (const id of ["org_1", "org_2", "org_3", "org_4", "org_5"]) await t.DB.prepare("INSERT INTO orgs (id, name) VALUES (?, ?)").bind(id, id).run();
  }, 60_000);
  afterAll(() => t?.dispose());

  it("gives each loop its own turn through every company", async () => {
    const seen: string[][] = [];
    for (let i = 0; i < 3; i++) seen.push(await orgsForRun(env, "loop-a"));
    expect(seen).toEqual([["org_1", "org_2"], ["org_3", "org_4"], ["org_5", "org_1"]]);
    // Another loop keeps its own cursor.
    expect(await orgsForRun(env, "loop-b")).toEqual(["org_1", "org_2"]);
  });

  it("takes every company, with no cursor written, while they fit in one run", async () => {
    const wide = { ...env, JOB_ORGS_PER_RUN: "10" } as Bindings;
    expect(await orgsForRun(wide, "loop-c")).toHaveLength(5);
    expect(await db(t.DB).select().from(schema.jobOrgCursors).all()).toHaveLength(2);
  });

  it("records in the heartbeat which companies a job ran for, even when it fails", async () => {
    await job(env, "*/5 * * * *", "cron test slices", async () => {
      await orgsForRun(env, "loop-d");
      throw new Error("boom");
    });
    const row = await db(t.DB).select().from(schema.jobRuns).get();
    expect(row).toMatchObject({ job: "cron test slices", lastOk: false, lastOrgCount: 2, orgsTotal: 5 });
    expect(JSON.parse(row!.lastOrgs!)).toEqual(["org_1", "org_2"]);
  });
});
