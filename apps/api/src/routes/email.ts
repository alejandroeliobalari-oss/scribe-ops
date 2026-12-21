/**
 * Owned by workstream: Email automation and intro meetings.
 * Google connection (Gmail + Calendar), Email Templates, compose/send, outbox, Settings > Email.
 */
import { Hono } from "hono";
import { appUrlFor, bounceToCompany, oauthState } from "../company/address";
import { HTTPException } from "hono/http-exception";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { decodeIdToken, generateCodeVerifier, generateState } from "arctic";
import { and, asc, desc, eq, gt, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  DEFAULT_SYSTEM_TEMPLATES,
  EmailRuleInput,
  EmailRuleTestInput,
  EmailSettingsInput,
  EmailTemplateInput,
  SendEmailInput,
  formatShiftDate,
  formatShiftTimeRange,
  gmailComposeUrl,
  renderTemplate,
  type EmailRecipient,
  type EmailStatus,
  type OutboxEmail,
  type PlaceholderValues,
  type RenderedEmail,
  type SendEmailResult,
  type TemplateStats, dateFormat } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { providerFilter } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import type { AppEnv, Bindings } from "../env";
import { emitLive } from "../live/hub";
import {
  GOOGLE_SCOPES,
  deleteGoogleConnection,
  getGoogleConnection,
  googleClient,
  saveGoogleConnection,
} from "../google/token";
import { loadShiftContext, scribeValues, shiftValues } from "../email/context";
import { deliver, resolveManual, retryEmail } from "../email/outbox";
import { getEmailSettings, saveEmailSettings } from "../email/settings";
import { ensureSystemTemplates } from "../email/templates";
import { ensureStarterRules, listRules, testRule, toRule } from "../email/rules";
import { INBOX_PURPOSE_COOKIE, isTaskRulesConnect, taskRulesReturnPath } from "./task-rules";
import { saveOwnInbox } from "../task-rules/inbox";
import { allowed } from "@scribe-ops/shared";

const t = schema.emailTemplates;
const er = schema.emailRules;

async function ownTemplate(env: Bindings, orgId: string, id: string): Promise<boolean> {
  return !!(await db(env.DB).select({ id: t.id }).from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get());
}
const STATE_COOKIE = "so_gconnect_state";
const VERIFIER_COOKIE = "so_gconnect_verifier";
/** Scopes the email workstream needs to work at all; gmail.readonly is optional (assistant). */
const REQUIRED_SCOPES = GOOGLE_SCOPES.filter((s) => s.startsWith("https://"));

async function resolveRecipients(env: Bindings, orgId: string, refs: { type: "provider" | "scribe"; id: string }[]) {
  const d = db(env.DB);
  const providerIds = refs.filter((r) => r.type === "provider").map((r) => r.id);
  const scribeIds = refs.filter((r) => r.type === "scribe").map((r) => r.id);
  const providers = providerIds.length
    ? await d.select().from(schema.providers).where(and(eq(schema.providers.orgId, orgId), inArray(schema.providers.id, providerIds)))
    : [];
  const scribes = scribeIds.length
    ? await d.select().from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, scribeIds)))
    : [];
  return refs.flatMap((r): { ref: EmailRecipient; values: PlaceholderValues }[] => {
    if (r.type === "provider") {
      const p = providers.find((x) => x.id === r.id);
      return p ? [{ ref: { type: "provider", id: p.id, name: p.name, email: p.email }, values: { "provider.name": p.name } }] : [];
    }
    const s = scribes.find((x) => x.id === r.id);
    return s ? [{ ref: { type: "scribe", id: s.id, name: s.name, email: s.personalEmail }, values: scribeValues(s) }] : [];
  });
}

async function renderAll(
  c: { env: Bindings; var: { user: { orgId: string; name: string } } },
  input: z.infer<typeof SendEmailInput>,
): Promise<RenderedEmail[]> {
  const orgId = c.var.user.orgId;
  let base: PlaceholderValues = { "admin.name": c.var.user.name };
  if (input.shiftId) {
    const ctx = await loadShiftContext(c.env, orgId, input.shiftId);
    if (!ctx) throw new HTTPException(404, { message: "shift not found" });
    base = { ...shiftValues(ctx), ...base };
  }
  const recipients = await resolveRecipients(c.env, orgId, input.recipients);
  return recipients.map(({ ref, values }) => {
    const all = { ...base, ...values };
    const subject = renderTemplate(input.subject, all);
    const body = renderTemplate(input.body, all);
    return {
      recipient: ref,
      subject: subject.text,
      body: body.text,
      missing: [...new Set([...subject.missing, ...body.missing])],
    } satisfies RenderedEmail;
  });
}

function toOutboxEmail(r: typeof schema.emailOutbox.$inferSelect): OutboxEmail {
  return {
    id: r.id,
    kind: r.kind,
    toEmail: r.toEmail,
    toName: r.toName,
    subject: r.subject,
    status: r.status,
    error: r.error,
    composeUrl: gmailComposeUrl(r.toEmail, r.subject, r.body),
    sentAt: r.sentAt,
    createdAt: r.createdAt,
  };
}

const live = (c: { env: Bindings; executionCtx: { waitUntil(p: Promise<unknown>): void } }, orgId: string, entity: "email" | "email_template", id: string, op: "create" | "update" | "delete") =>
  c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity, id, op }));

export const emailRoutes = new Hono<AppEnv>()
  // ---- status, settings, Google connection ------------------------------
  .get("/status", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const conn = await getGoogleConnection(c.env, orgId);
    const body: EmailStatus = {
      google: conn
        ? { email: conn.email, scopes: conn.scopes, missingScopes: REQUIRED_SCOPES.filter((s) => !conn.scopes.includes(s)), connectedAt: conn.connectedAt }
        : null,
      settings: await getEmailSettings(c.env, orgId),
    };
    return c.json(body);
  })
  .put("/settings", requireManager("settings"), async (c) => {
    const input = EmailSettingsInput.parse(await c.req.json());
    if (input.bookingStartTime >= input.bookingEndTime) return c.json({ error: "booking_hours_invalid" }, 400);
    try {
      dateFormat("en-US", { timeZone: input.bookingTimezone });
    } catch {
      return c.json({ error: "timezone_invalid" }, 400);
    }
    await saveEmailSettings(c.env, c.var.user.orgId, input);
    live(c, c.var.user.orgId, "email", "settings", "update");
    return c.json(input);
  })
  /** Full-page navigation from Settings > Email. Starts Google consent for Gmail + Calendar. */
  .get("/google/connect", requireManager("settings"), async (c) => {
    // Multi-company: the state names this company's address, so the root can send Google's answer back (docs/adr/0067).
    const state = await oauthState(c, generateState());
    const verifier = generateCodeVerifier();
    const url = googleClient(c.env).createAuthorizationURL(state, verifier, [...GOOGLE_SCOPES]);
    url.searchParams.set("access_type", "offline");
    // Account chooser + consent: browsers are often signed in to several Google accounts.
    url.searchParams.set("prompt", "consent select_account");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("login_hint", c.var.user.email);
    const opts = { httpOnly: true, secure: c.env.API_URL.startsWith("https"), sameSite: "Lax" as const, path: "/", maxAge: 600 };
    setCookie(c, STATE_COOKIE, state, opts);
    setCookie(c, VERIFIER_COOKIE, verifier, opts);
    return c.redirect(url.toString());
  })
  // One redirect URI for both Google connects: Settings > Email (the org's account) and the
  // first sign-in or Settings > You (one person's read-only Gmail, docs/adr/0037), told apart by a cookie.
  .get("/google/callback", bounceToCompany, requireAdmin(), async (c) => {
    const app = await appUrlFor(c);
    const forRules = isTaskRulesConnect(c);
    const rulesBack = taskRulesReturnPath(c);
    deleteCookie(c, INBOX_PURPOSE_COOKIE, { path: "/" });
    const back = (q: string) => c.redirect(forRules ? `${app}${rulesBack}${/[?&]$/.test(rulesBack) ? "" : "?"}gmail=${q}` : `${app}/settings?google=${q}`);
    if (!forRules && !allowed(c.var.user, "settings")) return c.json({ error: "forbidden" }, 403);
    const { code, state, error } = c.req.query();
    const expected = getCookie(c, STATE_COOKIE);
    const verifier = getCookie(c, VERIFIER_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: "/" });
    deleteCookie(c, VERIFIER_COOKIE, { path: "/" });
    if (error) return back(error === "access_denied" ? "denied" : "error");
    if (!code || !state || !verifier || state !== expected) return back("state");
    if (forRules) {
      const tokens = await googleClient(c.env).validateAuthorizationCode(code, verifier);
      const claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
      const email = String(claims.email ?? "").toLowerCase();
      if (!email || claims.email_verified !== true) return back("error");
      if (!tokens.hasRefreshToken()) return back("no_refresh_token");
      if (!(tokens.hasScopes() ? tokens.scopes() : []).includes("https://www.googleapis.com/auth/gmail.readonly")) return back("scopes");
      await saveOwnInbox(c.env, { orgId: c.var.user.orgId, userId: c.var.user.userId, email, refreshToken: tokens.refreshToken(), accessToken: tokens.accessToken(), expiresAt: tokens.accessTokenExpiresAt() });
      return back("connected");
    }

    const tokens = await googleClient(c.env).validateAuthorizationCode(code, verifier);
    const claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
    const email = String(claims.email ?? "").toLowerCase();
    if (!email || claims.email_verified !== true) return back("error");
    if (!tokens.hasRefreshToken()) return back("no_refresh_token");
    const scopes = tokens.hasScopes() ? tokens.scopes() : [];
    if (!scopes.includes("https://www.googleapis.com/auth/gmail.send")) return back("scopes");

    await saveGoogleConnection(c.env, {
      orgId: c.var.user.orgId,
      email,
      refreshToken: tokens.refreshToken(),
      accessToken: tokens.accessToken(),
      expiresAt: tokens.accessTokenExpiresAt(),
      scopes,
      userId: c.var.user.userId,
    });
    live(c, c.var.user.orgId, "email", "google", "update");
    return back("connected");
  })
  .delete("/google", requireManager("settings"), async (c) => {
    await deleteGoogleConnection(c.env, c.var.user.orgId);
    live(c, c.var.user.orgId, "email", "google", "delete");
    return c.body(null, 204);
  })

  // ---- Email Templates -------------------------------------------------
  .get("/templates", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    await ensureSystemTemplates(c.env, orgId);
    const rows = await db(c.env.DB).select().from(t).where(eq(t.orgId, orgId)).orderBy(asc(t.name));
    // System templates first, in a fixed order; then custom ones by name.
    const order = Object.keys(DEFAULT_SYSTEM_TEMPLATES);
    rows.sort((a, b) => {
      const ia = a.systemKey ? order.indexOf(a.systemKey) : 99;
      const ib = b.systemKey ? order.indexOf(b.systemKey) : 99;
      return ia - ib || a.name.localeCompare(b.name);
    });
    return c.json(rows);
  })
  /** CHT9: last send and sends this month, per template (sent or opened in Gmail). */
  .get("/templates/stats", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const o = schema.emailOutbox;
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const rows = await db(c.env.DB)
      .select({
        templateId: o.templateId,
        lastSentAt: sql<string | null>`max(coalesce(${o.sentAt}, ${o.createdAt}))`,
        sentThisMonth: sql<number>`sum(case when ${o.createdAt} >= ${monthStart} then 1 else 0 end)`,
      })
      .from(o)
      .where(and(eq(o.orgId, orgId), isNotNull(o.templateId), inArray(o.status, ["sent", "opened_manually", "bounced"])))
      .groupBy(o.templateId);
    const out: TemplateStats[] = rows.map((r) => ({ templateId: r.templateId!, lastSentAt: r.lastSentAt, sentThisMonth: Number(r.sentThisMonth ?? 0) }));
    return c.json(out);
  })
  .post("/templates", requireManager("settings"), async (c) => {
    const input = EmailTemplateInput.parse(await c.req.json());
    const row = { id: newId("tpl"), orgId: c.var.user.orgId, systemKey: null, ...input, updatedAt: nowIso() };
    await db(c.env.DB).insert(t).values(row);
    live(c, row.orgId, "email_template", row.id, "create");
    return c.json(row, 201);
  })
  .patch("/templates/:id", requireManager("settings"), async (c) => {
    const input = EmailTemplateInput.partial().parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const res = await db(c.env.DB).update(t).set({ ...input, updatedAt: nowIso() }).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c, orgId, "email_template", id, "update");
    return c.json(res[0]);
  })
  .post("/templates/:id/duplicate", requireManager("settings"), async (c) => {
    const orgId = c.var.user.orgId;
    const src = await db(c.env.DB).select().from(t).where(and(eq(t.id, c.req.param("id")), eq(t.orgId, orgId))).get();
    if (!src) return c.json({ error: "not_found" }, 404);
    const row = { id: newId("tpl"), orgId, systemKey: null, name: `${src.name} (copy)`, subject: src.subject, body: src.body, updatedAt: nowIso() };
    await db(c.env.DB).insert(t).values(row);
    live(c, orgId, "email_template", row.id, "create");
    return c.json(row, 201);
  })
  /** Puts a system template back to the app's default text. */
  .post("/templates/:id/reset", requireManager("settings"), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const src = await db(c.env.DB).select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!src) return c.json({ error: "not_found" }, 404);
    if (!src.systemKey) return c.json({ error: "not_a_system_template" }, 400);
    const def = DEFAULT_SYSTEM_TEMPLATES[src.systemKey];
    const res = await db(c.env.DB)
      .update(t)
      .set({ name: def.name, subject: def.subject, body: def.body, updatedAt: nowIso() })
      .where(eq(t.id, id))
      .returning();
    live(c, orgId, "email_template", id, "update");
    return c.json(res[0]);
  })
  .delete("/templates/:id", requireManager("settings"), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const src = await db(c.env.DB).select({ systemKey: t.systemKey }).from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!src) return c.json({ error: "not_found" }, 404);
    if (src.systemKey) return c.json({ error: "system_template_not_deletable" }, 400);
    await db(c.env.DB).delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId)));
    live(c, orgId, "email_template", id, "delete");
    return c.body(null, 204);
  })

  // ---- Email rules (docs/adr/0038) ---------------------------------------
  .get("/rules", requireAdmin(), async (c) => c.json(await listRules(c.env, c.var.user.orgId)))
  .post("/rules", requireManager("settings"), async (c) => {
    const input = EmailRuleInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    if (!(await ownTemplate(c.env, orgId, input.templateId))) return c.json({ error: "invalid_input", message: "Unknown email" }, 400);
    const d = db(c.env.DB);
    const last = await d.select({ p: sql<number>`coalesce(max(${er.position}), 0)` }).from(er).where(eq(er.orgId, orgId)).get();
    const id = newId("erl");
    await d.insert(er).values({ id, orgId, ...input, position: (last?.p ?? 0) + 1, createdBy: c.var.user.userId });
    live(c, orgId, "email", "rules", "create");
    return c.json(toRule((await d.select().from(er).where(eq(er.id, id)).get())!), 201);
  })
  .patch("/rules/:id", requireManager("settings"), async (c) => {
    const input = EmailRuleInput.partial().parse(await c.req.json());
    const orgId = c.var.user.orgId;
    if (input.templateId && !(await ownTemplate(c.env, orgId, input.templateId))) return c.json({ error: "invalid_input", message: "Unknown email" }, 400);
    const res = await db(c.env.DB)
      .update(er)
      .set({ ...input, updatedAt: nowIso() })
      .where(and(eq(er.id, c.req.param("id")), eq(er.orgId, orgId)))
      .returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c, orgId, "email", "rules", "update");
    return c.json(toRule(res[0]));
  })
  .post("/rules/:id/duplicate", requireManager("settings"), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const src = await d.select().from(er).where(and(eq(er.id, c.req.param("id")), eq(er.orgId, orgId))).get();
    if (!src) return c.json({ error: "not_found" }, 404);
    const id = newId("erl");
    const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = src;
    await d.insert(er).values({ ...rest, id, name: `${src.name} (copy)`, enabled: false, starterKey: null, position: src.position, createdBy: c.var.user.userId });
    live(c, orgId, "email", "rules", "create");
    return c.json(toRule((await d.select().from(er).where(eq(er.id, id)).get())!), 201);
  })
  .delete("/rules/:id", requireManager("settings"), async (c) => {
    const orgId = c.var.user.orgId;
    const res = await db(c.env.DB).delete(er).where(and(eq(er.id, c.req.param("id")), eq(er.orgId, orgId))).returning({ id: er.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c, orgId, "email", "rules", "delete");
    return c.body(null, 204);
  })
  /** Puts back any starter rule that was deleted (as it first was). */
  .post("/rules/restore-starters", requireManager("settings"), async (c) => {
    const orgId = c.var.user.orgId;
    await db(c.env.DB).update(schema.emailSettings).set({ rulesSeededAt: null }).where(eq(schema.emailSettings.orgId, orgId));
    await ensureStarterRules(c.env, orgId);
    live(c, orgId, "email", "rules", "create");
    return c.json(await listRules(c.env, orgId));
  })
  /** Test rule: what it would send for one shift, without sending. */
  .post("/rules/test", requireAdmin(), async (c) => {
    const { rule, shiftId } = EmailRuleTestInput.parse(await c.req.json());
    const res = await testRule(c.env, c.var.user.orgId, rule, shiftId);
    return res ? c.json(res) : c.json({ error: "not_found" }, 404);
  })

  // ---- Compose and send ------------------------------------------------
  .get("/recipients", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const [providers, scribes] = await Promise.all([
      d.select().from(schema.providers).where(eq(schema.providers.orgId, orgId)).orderBy(asc(schema.providers.name)),
      d.select().from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true))).orderBy(asc(schema.scribes.name)),
    ]);
    const out: EmailRecipient[] = [
      ...providers.map((p) => ({ type: "provider" as const, id: p.id, name: p.name, email: p.email })),
      ...scribes.map((s) => ({ type: "scribe" as const, id: s.id, name: s.name, email: s.personalEmail })),
    ];
    return c.json(out);
  })
  /** Upcoming Shifts for the compose screen's optional Shift picker (next 45 days). */
  .get("/shift-options", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const s = schema;
    const now = Date.now();
    const rows = await db(c.env.DB)
      .select({
        id: s.shifts.id,
        startsAt: s.shifts.startsAt,
        endsAt: s.shifts.endsAt,
        status: s.shifts.status,
        providerId: s.providers.id,
        providerName: s.providers.name,
        siteName: s.sites.name,
        tz: s.sites.timezone,
        scribeId: s.shifts.scribeId,
        scribeName: s.scribes.name,
      })
      .from(s.shifts)
      .innerJoin(s.providers, eq(s.shifts.providerId, s.providers.id))
      .innerJoin(s.sites, eq(s.shifts.siteId, s.sites.id))
      .leftJoin(s.scribes, eq(s.shifts.scribeId, s.scribes.id))
      .where(
        and(
          eq(s.shifts.orgId, orgId),
          gt(s.shifts.startsAt, new Date(now - 86_400_000).toISOString()),
          lt(s.shifts.startsAt, new Date(now + 45 * 86_400_000).toISOString()),
          await providerFilter(c, s.shifts.providerId),
        ),
      )
      .orderBy(asc(s.shifts.startsAt))
      .limit(300);
    return c.json(
      rows
        .filter((r) => r.status !== "cancelled")
        .map((r) => ({
          id: r.id,
          providerId: r.providerId,
          scribeId: r.scribeId,
          label: `${formatShiftDate(r.startsAt, r.tz)}, ${formatShiftTimeRange(r.startsAt, r.endsAt, r.tz)} · ${r.providerName} · ${r.siteName} · ${r.scribeName ?? "Open"}`,
        })),
    );
  })
  .post("/preview", requireAdmin(), async (c) => {
    const input = SendEmailInput.parse(await c.req.json());
    return c.json(await renderAll(c, input));
  })
  .post("/send", requireAdmin(), async (c) => {
    const input = SendEmailInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const connected = !!(await getGoogleConnection(c.env, orgId));
    const rendered = await renderAll(c, input);
    const results: SendEmailResult["results"] = [];
    for (const r of rendered) {
      if (!r.recipient.email) {
        results.push({ recipient: r.recipient, status: "skipped", composeUrl: null, error: "no email address on file" });
        continue;
      }
      const res = await deliver(c.env, {
        orgId,
        kind: "manual",
        to: r.recipient.email,
        toName: r.recipient.name,
        subject: r.subject,
        body: r.body,
        templateId: input.templateId ?? null,
        subjectId: input.shiftId ?? null,
        sentBy: c.var.user.userId,
      });
      results.push({ recipient: r.recipient, status: res.status, composeUrl: res.status === "sent" ? null : res.composeUrl, error: res.error });
    }
    const body: SendEmailResult = { mode: connected ? "gmail" : "compose", results };
    return c.json(body);
  })

  // ---- Outbox ----------------------------------------------------------
  .get("/outbox", requireAdmin(), async (c) => {
    const rows = await db(c.env.DB)
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.orgId, c.var.user.orgId))
      .orderBy(desc(schema.emailOutbox.createdAt))
      .limit(100);
    return c.json(rows.map(toOutboxEmail));
  })
  .post("/outbox/:id/opened", requireAdmin(), async (c) => {
    const ok = await resolveManual(c.env, c.var.user.orgId, c.req.param("id"), "opened_manually");
    if (!ok) return c.json({ error: "not_found" }, 404);
    live(c, c.var.user.orgId, "email", c.req.param("id"), "update");
    return c.json({ ok: true });
  })
  .post("/outbox/:id/dismiss", requireAdmin(), async (c) => {
    const ok = await resolveManual(c.env, c.var.user.orgId, c.req.param("id"), "dismissed");
    if (!ok) return c.json({ error: "not_found" }, 404);
    live(c, c.var.user.orgId, "email", c.req.param("id"), "update");
    return c.json({ ok: true });
  })
  .post("/outbox/:id/retry", requireAdmin(), async (c) => {
    const res = await retryEmail(c.env, c.var.user.orgId, c.req.param("id"));
    if (!res) return c.json({ error: "not_found" }, 404);
    return c.json(res);
  });

