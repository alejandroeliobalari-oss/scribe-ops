import { describe, expect, it } from "vitest";
import { chatAccess } from "./chat";
import { clientScopeFor, scribeClientIds, scribeInClientScope, siteInClientScope } from "./client-wall";

describe("the client wall (docs/adr/0035)", () => {
  it("works out a scribe's clients from divisions and sites, ignoring unplaced ones", () => {
    expect(scribeClientIds(["um", null], ["jh", "um", null])).toEqual(["jh", "um"]);
    expect(scribeClientIds([], [])).toEqual([]);
  });

  it("walls nothing while the org has no clients", () => {
    expect(clientScopeFor({ wallOn: false, role: "scribe", scribeClientIds: [] })).toBe("all");
    expect(clientScopeFor({ wallOn: true, role: "account_manager" })).toBe("all");
    expect(clientScopeFor({ wallOn: true, role: "chief_scribe", managedDivisionClientIds: ["um", null, "um"] })).toEqual(["um"]);
    expect(clientScopeFor({ wallOn: true, role: "scribe", scribeClientIds: ["jh"] })).toEqual(["jh"]);
  });

  it("keeps sites with no client open to everyone", () => {
    expect(siteInClientScope(null, ["um"])).toBe(true);
    expect(siteInClientScope("jh", ["um"])).toBe(false);
    expect(siteInClientScope("jh", "all")).toBe(true);
  });

  it("shows unplaced scribes to managers only", () => {
    expect(scribeInClientScope([], ["um"], true)).toBe(true);
    expect(scribeInClientScope([], ["um"], false)).toBe(false);
    expect(scribeInClientScope(["jh", "um"], ["um"], false)).toBe(true);
  });

  it("keeps a client's chat to its people", () => {
    const base = { divisionId: null, divisionIds: [], member: false };
    expect(chatAccess({ ...base, kind: "client", role: "scribe", clientId: "um", clientScope: ["um"] }).read).toBe(true);
    expect(chatAccess({ ...base, kind: "client", role: "scribe", clientId: "um", clientScope: ["jh"] }).read).toBe(false);
    expect(chatAccess({ ...base, kind: "topic", role: "scribe", clientId: "um", clientScope: ["jh"] }).read).toBe(false);
    expect(chatAccess({ ...base, kind: "announcements", role: "scribe", clientScope: ["jh"] }).read).toBe(true);
  });
});
