import { describe, expect, it } from "vitest";
import { canRetry, detailsDue, detailsDueOn, firstWeekItems, inviteStage, portalInviteEmail, runOutcome, starterViews } from "./onboarding";

describe("first-week items", () => {
  it("ticks what Roster can tell and keeps the scribe's own ticks", () => {
    const items = firstWeekItems({ handbook: "2026-12-19T10:00:00Z" }, { installed: true, pushOn: false, hasPhone: false, metChief: false });
    expect(items.find((i) => i.key === "install")).toMatchObject({ done: true, auto: true });
    expect(items.find((i) => i.key === "handbook")).toMatchObject({ done: true, auto: false });
    expect(items.filter((i) => i.done)).toHaveLength(2);
  });
});

describe("details check", () => {
  it("is due when never confirmed or after six months", () => {
    const now = new Date("2026-12-19T00:00:00Z");
    expect(detailsDue(null, now)).toBe(true);
    expect(detailsDue("2026-10-01T00:00:00Z", now)).toBe(false);
    expect(detailsDue("2026-06-01T00:00:00Z", now)).toBe(true);
    expect(detailsDueOn("2026-06-01T00:00:00Z")).toBe("2026-11-30");
  });
});

describe("invites", () => {
  it("names the furthest step reached", () => {
    expect(inviteStage({ invitedAt: null, signedIn: false, installed: false, pushOn: false })).toBe("not_invited");
    expect(inviteStage({ invitedAt: "x", signedIn: true, installed: false, pushOn: false })).toBe("signed_in");
    expect(inviteStage({ invitedAt: null, signedIn: true, installed: true, pushOn: true })).toBe("push_on");
  });
  it("writes the welcome version for new hires", () => {
    const e = portalInviteEmail({ name: "Dana Reyes", workEmail: "dana@w.test" }, "https://roster.test", { welcome: true, chiefName: "Ale" });
    expect(e.subject).toContain("Welcome");
    expect(e.body).toContain("Hi Dana,");
    expect(e.body).toContain("https://roster.test");
    expect(e.body).toContain("first week");
  });
});

describe("runs", () => {
  it("needs attention while a step failed or waits for a manual send", () => {
    expect(runOutcome([{ status: "done" }, { status: "skipped" }])).toBe("done");
    expect(runOutcome([{ status: "done" }, { status: "needs_manual" }])).toBe("attention");
    expect(canRetry({ key: "invite", status: "failed" })).toBe(true);
    expect(canRetry({ key: "scribe", status: "failed" })).toBe(false);
  });
  it("makes a day view plus one week view per Site, at most four", () => {
    const v = starterViews(["E", "D", "C", "B", "A"].map((n) => ({ id: `s_${n}`, name: n })));
    expect(v.map((x) => x.name)).toEqual(["Today, day view", "A", "B", "C", "D"]);
    expect(v[1]!.params).toBe("site=s_A&view=week");
  });
});
