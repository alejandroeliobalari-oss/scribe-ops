/**
 * Owner console for Roster staff (multi-company M5, docs/adr/0071), at /api/owner on the shared
 * address only. Every route is behind requireStaff(); every change goes in the staff log, and what
 * touches a company also goes in that company's own Activity Log.
 */
import { Hono, type Context } from "hono";
import { CompanyNumbersInput, CompanyStatusInput, slugFromName, type OwnerMe } from "@scribe-ops/shared";
import { recordActivity } from "../activity/record";
import { companyById, companyUrl, multiCompany } from "../company/address";
import type { AppEnv } from "../env";
import { customerExport } from "../export/customer";
import { assignNumbers, ownerCompanies, ownerCompany, ownerHealth, ownerSignUps, setCompanyStatus } from "../owner/companies";
import { logOwner, ownerLog } from "../owner/log";
import { requireStaff } from "../owner/staff";
import { openSupport } from "../owner/support";

const notFound = (c: Context<AppEnv>) => c.json({ error: "not_found", message: "That company isn't here any more." }, 404);

export const ownerRoutes = new Hono<AppEnv>()
  .use("*", requireStaff())
  .get("/me", (c) => c.json({ email: c.var.staff.email, name: c.var.staff.name } satisfies OwnerMe))
  .get("/companies", async (c) => c.json(await ownerCompanies(c.env)))
  .get("/companies/:id", async (c) => {
    const company = await ownerCompany(c.env, c.req.param("id"));
    return company ? c.json(company) : notFound(c);
  })
  .put("/companies/:id/status", async (c) => {
    const input = CompanyStatusInput.parse(await c.req.json());
    const org = await companyById(c.env.DB, c.req.param("id"));
    if (!org) return notFound(c);
    if (input.status === "closed" && input.confirmName?.trim().toLowerCase() !== org.name.trim().toLowerCase()) return c.json({ error: "confirm_name", message: "Type the company's name exactly to close it." }, 422);
    const { changed, summary } = await setCompanyStatus(c.env, c.var.staff, org.id, input.status);
    if (changed) await logOwner(c.env.DB, c.var.staff, `company.${input.status}`, summary, org.id);
    return c.json(await ownerCompany(c.env, org.id));
  })
  /** Its own text and WhatsApp numbers; nulls put it back on the shared ones (docs/adr/0073). */
  .put("/companies/:id/numbers", async (c) => {
    const input = CompanyNumbersInput.parse(await c.req.json());
    const org = await companyById(c.env.DB, c.req.param("id"));
    if (!org) return notFound(c);
    const res = await assignNumbers(c.env, c.var.staff, org.id, input);
    if (!res.ok) return c.json({ error: res.reason, field: res.field, message: res.message }, 409);
    if (res.did) await logOwner(c.env.DB, c.var.staff, "company.numbers", `Set numbers for ${org.name}: ${res.did}`, org.id);
    return c.json(await ownerCompany(c.env, org.id));
  })
  /** The company's data as a zip, once it is closed: the leaving customer's copy (same file as their own export). */
  .post("/companies/:id/export", async (c) => {
    const org = await companyById(c.env.DB, c.req.param("id"));
    if (!org) return notFound(c);
    if (org.status !== "closed") return c.json({ error: "not_closed", message: "Close the company first. While it's open, its managers export their own data from Settings." }, 409);
    // Logged before the file is made: a copy that can't be recorded isn't given.
    await logOwner(c.env.DB, c.var.staff, "company.export", `Exported ${org.name}'s data`, org.id);
    await recordActivity(c.env, { orgId: org.id, actor: { type: "system", userId: null, name: `${c.var.staff.name} (Roster support)` }, action: "export.customer", entityType: "settings", entityId: null, summary: "Roster support exported your company's data", subject: null });
    const bytes = await customerExport(c.env.DB, org.id);
    const day = new Date().toISOString().slice(0, 10);
    return new Response(bytes, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="roster-${org.slug ?? slugFromName(org.name)}-${day}.zip"`, "cache-control": "no-store" } });
  })
  /** Opens a company under its support grant: a one-time link to its own address. */
  .post("/companies/:id/support", async (c) => {
    const org = await companyById(c.env.DB, c.req.param("id"));
    if (!org) return notFound(c);
    if (org.status !== "active") return c.json({ error: "not_active", message: `${org.name} is ${org.status}. Resume it first.` }, 409);
    const code = await openSupport(c.env.DB, c.var.staff, org.id);
    if (!code) return c.json({ error: "no_grant", message: `${org.name} hasn't let support in. A manager can turn it on in Settings > Security.` }, 403);
    await logOwner(c.env.DB, c.var.staff, "support.open", `Opened ${org.name} with support access`, org.id);
    return c.json({ to: `${multiCompany(c.env) ? companyUrl(c.env, org.slug) : ""}/auth/support?code=${encodeURIComponent(code)}` });
  })
  .get("/sign-ups", async (c) => c.json(await ownerSignUps(c.env)))
  .get("/health", async (c) => c.json(await ownerHealth(c.env)))
  .get("/log", async (c) => c.json(await ownerLog(c.env.DB)));
