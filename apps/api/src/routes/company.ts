/**
 * The company's own settings: its time zone (multi-company M2, docs/adr/0068), and its name,
 * notice sender name, logo and sign-in rule (M6, docs/adr/0073). Its messaging numbers show here
 * but only Roster staff assign them (company/numbers.ts).
 *   GET /api/company             CompanySettings for any signed-in manager
 *   PUT /api/company             { name, senderName } (settings permission, as every PUT here)
 *   PUT /api/company/logo        { dataUrl }   DELETE removes it
 *   PUT /api/company/sign-in-rule { domains, confirm? }; 409 locks_out names who couldn't sign in
 *   GET /api/company/time-zone   { timezone } for any signed-in manager
 *   PUT /api/company/time-zone   { timezone } (settings permission)
 */
import { Hono, type Context } from "hono";
import type { ZodError } from "zod";
import { CompanyDetailsInput, CompanyTimeZone, LogoInput, SignInRuleInput, emailMatchesDomains, tzLabel, type SignInRuleLockout } from "@scribe-ops/shared";
import { companyIdentity } from "../company/identity";
import { companySettings, lockedOutBy, saveCompanyDetails, saveLogo, saveSignInRule } from "../company/settings";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import type { AppEnv } from "../env";
import { actorOf, recordActivity } from "../activity/record";
import { emitLive } from "../live/hub";
import { orgZone, setOrgZone } from "../org-zone";

/** Records the change and has every open screen read the company again (live.ts, entity "company"). */
function changed(c: Context<AppEnv>, what: { action: string; subject: string; summary: string; fields: string[] }) {
  const u = c.var.user;
  c.executionCtx.waitUntil(
    Promise.all([
      recordActivity(c.env, { orgId: u.orgId, actor: actorOf(u), entityType: "settings", entityId: null, ...what }),
      emitLive(c.env, u.orgId, { entity: "company", id: u.orgId, op: "update" }),
    ]),
  );
}

const invalid = (c: Context<AppEnv>, e: ZodError) => c.json({ error: "invalid_input", message: e.issues[0]?.message ?? "Check what you entered." }, 400);

const settingsAnswer = async (c: Context<AppEnv>) => {
  const s = await companySettings(c.env, c.var.user.orgId);
  return s ? c.json(s) : c.json({ error: "not_found" }, 404);
};

export const companyRoutes = new Hono<AppEnv>()
  .get("/", requireManager(), settingsAnswer)
  .put("/", requireManager("settings"), async (c) => {
    const parsed = CompanyDetailsInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    const before = await companyIdentity(c.env, c.var.user.orgId);
    const after = { name: parsed.data.name, senderName: parsed.data.senderName || null };
    const did = [
      after.name !== before.name && `renamed the company from ${before.name} to ${after.name}`,
      after.senderName !== before.senderName && (after.senderName ? `set the notice sender name to ${after.senderName}` : "removed the notice sender name"),
    ].filter(Boolean);
    if (did.length) {
      await saveCompanyDetails(c.env, c.var.user.orgId, after);
      changed(c, { action: "settings.company", subject: "Company details", summary: did.join(" and "), fields: ["name", "senderName"] });
    }
    return settingsAnswer(c);
  })
  .put("/logo", requireManager("settings"), async (c) => {
    const parsed = LogoInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    await saveLogo(c.env, c.var.user.orgId, parsed.data.dataUrl);
    changed(c, { action: "settings.company_logo", subject: "Company logo", summary: "changed the company logo", fields: ["logo"] });
    return settingsAnswer(c);
  })
  .delete("/logo", requireManager("settings"), async (c) => {
    await saveLogo(c.env, c.var.user.orgId, null);
    changed(c, { action: "settings.company_logo", subject: "Company logo", summary: "removed the company logo", fields: ["logo"] });
    return settingsAnswer(c);
  })
  .put("/sign-in-rule", requireManager("settings"), async (c) => {
    const parsed = SignInRuleInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    const u = c.var.user;
    const { domains, confirm } = parsed.data;
    if (!emailMatchesDomains(u.email, domains))
      return c.json({ error: "own_email", message: `You sign in with ${u.email}, so this rule would lock you out. Add ${u.email.split("@")[1]} too.` }, 409);
    const out = await lockedOutBy(c.env, u.orgId, domains);
    if (out.length && !confirm) {
      const body: SignInRuleLockout = {
        error: "locks_out",
        message: `${out.length} ${out.length === 1 ? "person" : "people"} couldn't sign in with this rule.`,
        count: out.length,
        names: out.slice(0, 5).map((p) => p.name),
      };
      return c.json(body, 409);
    }
    await saveSignInRule(c.env, u.orgId, domains);
    changed(c, { action: "settings.sign_in_rule", subject: "Sign-in rule", summary: domains.length ? `limited sign-in to ${domains.join(", ")}` : "let any email domain sign in", fields: ["signInDomains"] });
    return settingsAnswer(c);
  })
  .get("/time-zone", requireManager(), async (c) => c.json({ timezone: await orgZone(db(c.env.DB), c.var.user.orgId) }))
  .put("/time-zone", requireManager("settings"), async (c) => {
    const parsed = CompanyTimeZone.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_input", message: "Pick a time zone from the list." }, 400);
    const u = c.var.user;
    const d = db(c.env.DB);
    const before = await orgZone(d, u.orgId);
    const { timezone } = parsed.data;
    if (timezone !== before) {
      await setOrgZone(d, u.orgId, timezone);
      c.executionCtx.waitUntil(
        Promise.all([
          recordActivity(c.env, { orgId: u.orgId, actor: actorOf(u), action: "settings.time_zone", entityType: "settings", entityId: null, subject: "Company time zone", summary: `changed the company time zone from ${tzLabel(before)} to ${tzLabel(timezone)}`, fields: ["timezone"] }),
          emitLive(c.env, u.orgId, { entity: "schedule_settings", id: "timezone", op: "update" }),
        ]),
      );
    }
    return c.json({ timezone });
  });
