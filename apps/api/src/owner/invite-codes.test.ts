/** Invite codes (docs/adr/0071): what sign-up relies on. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatInviteCode, normalizeInviteCode } from "@scribe-ops/shared";
import { createCompany } from "../company/service";
import { testD1 } from "../test/d1";
import { checkInviteCode, createInviteCode, newInviteCode, revokeInviteCode, withInviteCode } from "./invite-codes";

let t: Awaited<ReturnType<typeof testD1>>;
beforeAll(async () => void (t = await testD1()), 120_000);
afterAll(() => t?.dispose());

const make = (over: Partial<Parameters<typeof createInviteCode>[1]> = {}, now?: number) => createInviteCode(t.DB, { maxUses: 1, days: 30, createdByEmail: "staff@roster.test", ...over }, now);
const company = (slug: string) => () => createCompany(t.DB, { name: slug, slug, owner: { email: `boss@${slug}.test`, name: "Boss", googleSub: null } });
const row = (id: string) => t.DB.prepare("SELECT uses FROM invite_codes WHERE id = ?").bind(id).first<{ uses: number }>();
const useRows = async (id: string) => (await t.DB.prepare("SELECT org_id, email, company_name FROM invite_code_uses WHERE code_id = ?").bind(id).all()).results;

describe("codes", () => {
  it("are long, unambiguous and read the same however they're typed", () => {
    const code = newInviteCode();
    expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{12}$/);
    expect(formatInviteCode("abcdefghjkmn")).toBe("ABCD-EFGH-JKMN");
    expect(normalizeInviteCode(" abcd-efgh jkmn ")).toBe("ABCDEFGHJKMN");
  });

  it("are checked without being used", async () => {
    const c = await make();
    expect(await checkInviteCode(t.DB, formatInviteCode(c.code).toLowerCase())).toEqual({ ok: true, id: c.id });
    expect((await row(c.id))?.uses).toBe(0);
    expect(await checkInviteCode(t.DB, "NOPE")).toEqual({ ok: false, reason: "unknown" });
    expect(await checkInviteCode(t.DB, "")).toEqual({ ok: false, reason: "unknown" });
  });

  it("say why they don't work", async () => {
    const old = await make({ days: 1 }, Date.now() - 2 * 86_400_000);
    expect(await checkInviteCode(t.DB, old.code)).toEqual({ ok: false, reason: "expired" });
    const off = await make();
    expect(await revokeInviteCode(t.DB, off.id)).toBeTruthy();
    expect(await revokeInviteCode(t.DB, off.id)).toBeNull();
    expect(await checkInviteCode(t.DB, off.code)).toEqual({ ok: false, reason: "revoked" });
    const locked = await make({ email: "Ann@North.test" });
    expect(await checkInviteCode(t.DB, locked.code)).toMatchObject({ ok: true });
    expect(await checkInviteCode(t.DB, locked.code, "bob@north.test")).toEqual({ ok: false, reason: "other_email" });
    expect(await checkInviteCode(t.DB, locked.code, "ann@north.test")).toMatchObject({ ok: true });
  });
});

describe("withInviteCode", () => {
  it("makes the company once and links the sign-up to it", async () => {
    const c = await make();
    const made = await withInviteCode(t.DB, c.code, { email: "Boss@North.test", companyName: "North" }, company("north"));
    expect(made.ok).toBe(true);
    expect(await useRows(c.id)).toEqual([{ org_id: made.ok && made.orgId, email: "boss@north.test", company_name: "North" }]);
    let ran = false;
    expect(await withInviteCode(t.DB, c.code, { email: "x@y.test", companyName: "Again" }, async () => ((ran = true), company("again")()))).toEqual({ ok: false, reason: "invite_used" });
    expect(ran).toBe(false);
  });

  it("gives the use back when the company can't be made", async () => {
    const c = await make();
    expect(await withInviteCode(t.DB, c.code, { email: "a@b.test", companyName: "North" }, company("north"))).toEqual({ ok: false, reason: "taken" });
    await expect(withInviteCode(t.DB, c.code, { email: "a@b.test", companyName: "North" }, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect((await row(c.id))?.uses).toBe(0);
    expect(await useRows(c.id)).toEqual([]);
    expect(await checkInviteCode(t.DB, c.code)).toMatchObject({ ok: true });
  });

  it("lets only one of two racing sign-ups have the last use", async () => {
    const c = await make();
    const both = await Promise.all(["race-one", "race-two"].map((s) => withInviteCode(t.DB, c.code, { email: `a@${s}.test`, companyName: s }, company(s))));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect((await row(c.id))?.uses).toBe(1);
  });
});
