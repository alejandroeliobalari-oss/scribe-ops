/**
 * Provider portal writes (docs/adr/0051): requests and feedback from Provider logins, answers from
 * managers, the logins themselves, and one-time email sign-in links.
 *
 * - A request is a Task for the Provider's Chief Scribe (senior roles when the Division has none),
 *   due in 2 days. The sender sees its status and our reply; a reply emails them.
 * - A concern goes to the Client's Concerns list (raiseClientConcern); a Provider with no Client
 *   makes a Task for senior roles instead. A compliment is a shout-out the Scribe sees.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import {
  PROVIDER_REQUEST_DUE_DAYS,
  SIGN_IN_LINK_MINUTES,
  isOutsideLogin,
  providerItemLabel,
  type ProviderFeedbackInput,
  type ProviderLoginInput,
  type ProviderLoginView,
  type ProviderRequestInput,
  type ProviderRequestUpdate,
  type ProviderRequestView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { deliver } from "../email/outbox";
import { newToken, sha256Hex } from "../auth/session";
import { companyUrl } from "../company/address";
import { raiseClientConcern } from "../client-success/service";
import { loadScribes, type LinkedProvider } from "./load";
import { orgZone } from "../org-zone";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";
import { companyAppUrl } from "../company/identity";

const { users, providers, providerLogins, providerRequests, tasks, managerDivisions, divisions, shifts, sites, signInLinks, kudos, sessions } = schema;

export class PortalError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const when = (from: string | null | undefined, to: string | null | undefined) => (!from ? null : to && to !== from ? `${fmtDate(from)} to ${fmtDate(to)}` : fmtDate(from));

/** Chief Scribes of the Provider's Division; none = null (senior roles get it). */
async function chiefsOf(d: DB, orgId: string, divisionId: string | null): Promise<string[]> {
  if (!divisionId) return [];
  const rows = await d
    .select({ id: users.id })
    .from(managerDivisions)
    .innerJoin(users, eq(users.id, managerDivisions.userId))
    .where(and(eq(managerDivisions.divisionId, divisionId), eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  return rows.map((r) => r.id);
}

/** Lines about the Provider's Shifts on those days, for an "I'm off" Task. */
async function shiftsOnDays(d: DB, orgId: string, providerId: string, from: string, to: string): Promise<string[]> {
  const zone = await orgZone(d, orgId);
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, status: shifts.status, tz: sites.timezone, site: sites.name })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.providerId, providerId),
        eq(shifts.draft, false),
        gte(shifts.startsAt, new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString()),
        lte(shifts.startsAt, new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86_400_000).toISOString()),
      ),
    )
    .orderBy(asc(shifts.startsAt))
    .limit(60);
  return rows
    .filter((r) => {
      const day = dateIn(new Date(r.startsAt), r.tz || zone);
      return day >= from && day <= to && r.status !== "cancelled";
    })
    .map((r) => `- ${fmtDate(dateIn(new Date(r.startsAt), r.tz || zone))} at ${r.site}`);
}

interface Sender {
  orgId: string;
  userId: string;
  name: string;
}

export async function addRequest(env: Bindings, who: Sender, provider: LinkedProvider, input: ProviderRequestInput, now = new Date()): Promise<string> {
  const d = db(env.DB);
  const today = dateIn(now, await orgZone(d, who.orgId));
  const label = providerItemLabel(input.kind);
  const dates = when(input.fromDate, input.toDate);
  const chiefs = await chiefsOf(d, who.orgId, provider.divisionId);
  const affected = input.kind === "off" && input.fromDate ? await shiftsOnDays(d, who.orgId, provider.id, input.fromDate, input.toDate ?? input.fromDate) : [];
  const taskId = newId("tsk");
  const id = newId("prq");
  await d.batch([
    d.insert(tasks).values({
      id: taskId,
      orgId: who.orgId,
      title: `${provider.name}: ${label}${dates ? `, ${dates}` : ""}`.slice(0, 200),
      details: [
        `From ${who.name} in the provider portal.`,
        input.details ? `They wrote: ${input.details}` : null,
        affected.length ? `Their scheduled shifts on those days (cancel them as a provider cancellation if needed):\n${affected.join("\n")}` : null,
        input.kind === "off" && !affected.length ? "No scheduled shifts on those days." : null,
        `Answer them on the provider's page: /providers?id=${provider.id}`,
      ]
        .filter(Boolean)
        .join("\n"),
      dueDate: addDays(today, PROVIDER_REQUEST_DUE_DAYS),
      assignedTo: chiefs[0] ?? null,
      providerId: provider.id,
      source: "provider_portal",
    }),
    d.insert(providerRequests).values({
      id,
      orgId: who.orgId,
      providerId: provider.id,
      kind: input.kind,
      fromDate: input.fromDate ?? null,
      toDate: input.toDate ?? null,
      details: input.details ?? null,
      taskId,
      createdBy: who.userId,
      createdByName: who.name,
    }),
  ]);
  await notify(env, {
    orgId: who.orgId,
    to: chiefs.length ? { userIds: chiefs } : { roles: ["account_manager", "senior_chief"] },
    kind: "client_followup",
    title: `${provider.name}'s team: ${label}`,
    body: input.details ?? dates ?? null,
    link: `/providers?id=${provider.id}`,
    dedupeKey: `provider-request:${id}`,
  });
  return id;
}

export async function addFeedback(env: Bindings, who: Sender, provider: LinkedProvider, input: ProviderFeedbackInput, now = new Date()): Promise<string> {
  const d = db(env.DB);
  const today = dateIn(now, await orgZone(d, who.orgId));
  const id = newId("prq");
  let concernId: string | null = null;
  let kudosId: string | null = null;
  let taskId: string | null = null;
  let scribeName: string | null = null;
  if (input.scribeId) {
    const mine = await loadScribes(d, who.orgId, [provider], now);
    const s = mine.find((x) => x.id === input.scribeId);
    if (!s) throw new PortalError("unknown_scribe", "Pick one of your scribes.", 404);
    scribeName = s.name;
  }
  if (input.kind === "compliment") {
    kudosId = newId("kud");
    await d.insert(kudos).values({ id: kudosId, orgId: who.orgId, scribeId: input.scribeId!, fromUserId: who.userId, fromName: `${who.name} (${provider.name}'s team)`.slice(0, 120), message: input.message });
    await notify(env, { orgId: who.orgId, to: { scribeIds: [input.scribeId!] }, kind: "kudos", title: `${who.name} from ${provider.name}'s team says thanks`, body: input.message, link: "/me", dedupeKey: `kudos:${kudosId}` });
  } else {
    const div = provider.divisionId ? await d.select({ clientId: divisions.clientId }).from(divisions).where(and(eq(divisions.id, provider.divisionId), eq(divisions.orgId, who.orgId))).get() : null;
    const title = `${provider.name}'s team${scribeName ? ` about ${scribeName}` : ""}: ${input.message}`.slice(0, 200);
    const details = [`From ${who.name} in the provider portal.`, input.date ? `About ${fmtDate(input.date)}.` : null, input.message].filter(Boolean).join("\n");
    if (div?.clientId) {
      concernId = await raiseClientConcern(env, who.orgId, div.clientId, { title, details, raisedOn: today, providerId: provider.id }, who.userId, today);
    } else {
      taskId = newId("tsk");
      await d.insert(tasks).values({ id: taskId, orgId: who.orgId, title, details, dueDate: addDays(today, PROVIDER_REQUEST_DUE_DAYS), providerId: provider.id, scribeId: input.scribeId ?? null, source: "provider_portal" });
      await notify(env, { orgId: who.orgId, to: { roles: ["account_manager", "senior_chief"] }, kind: "client_followup", title: `${provider.name}'s team raised a concern`, body: input.message, link: `/providers?id=${provider.id}`, dedupeKey: `provider-concern:${id}` });
    }
  }
  await d.insert(providerRequests).values({
    id,
    orgId: who.orgId,
    providerId: provider.id,
    kind: input.kind,
    fromDate: input.date ?? null,
    details: input.message,
    scribeId: input.scribeId ?? null,
    // A compliment needs nothing from us.
    status: input.kind === "compliment" ? "done" : "received",
    taskId,
    concernId,
    kudosId,
    createdBy: who.userId,
    createdByName: who.name,
  });
  return id;
}

export async function listRequests(d: DB, orgId: string, providerIds: string[], limit = 100): Promise<ProviderRequestView[]> {
  if (!providerIds.length) return [];
  const rows = await d
    .select({ r: providerRequests, providerName: providers.name, scribeName: schema.scribes.name })
    .from(providerRequests)
    .innerJoin(providers, eq(providers.id, providerRequests.providerId))
    .leftJoin(schema.scribes, eq(schema.scribes.id, providerRequests.scribeId))
    .where(and(eq(providerRequests.orgId, orgId), inArray(providerRequests.providerId, providerIds.slice(0, 90))))
    .orderBy(desc(providerRequests.createdAt))
    .limit(limit);
  return rows.map(({ r, providerName, scribeName }) => ({
    id: r.id,
    providerId: r.providerId,
    providerName,
    kind: r.kind,
    fromDate: r.fromDate,
    toDate: r.toDate,
    details: r.details,
    scribeName,
    status: r.status,
    reply: r.reply,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

/** A manager answers a request: status and an optional reply; the sender gets an email when there's a reply or it's closed. */
export async function answerRequest(env: Bindings, orgId: string, providerId: string, requestId: string, input: ProviderRequestUpdate, byUserId: string): Promise<boolean> {
  const d = db(env.DB);
  const row = await d.select().from(providerRequests).where(and(eq(providerRequests.id, requestId), eq(providerRequests.orgId, orgId), eq(providerRequests.providerId, providerId))).get();
  if (!row) return false;
  const reply = input.reply === undefined ? row.reply : (input.reply ?? null);
  await d.update(providerRequests).set({ status: input.status, reply, updatedAt: nowIso(), updatedBy: byUserId }).where(eq(providerRequests.id, row.id));
  const closed = input.status === "done" || input.status === "declined";
  if (row.taskId && closed) await d.update(tasks).set({ status: "done", completedAt: nowIso() }).where(and(eq(tasks.id, row.taskId), eq(tasks.orgId, orgId), eq(tasks.status, "open")));
  const changed = reply !== row.reply || (closed && row.status !== input.status);
  if (changed && row.createdBy) {
    const sender = await d.select({ email: users.email, name: users.name, removedAt: users.removedAt, role: users.role }).from(users).where(and(eq(users.id, row.createdBy), eq(users.orgId, orgId))).get();
    if (sender && !sender.removedAt && sender.role === "provider") {
      const p = await d.select({ name: providers.name }).from(providers).where(eq(providers.id, providerId)).get();
      const label = providerItemLabel(row.kind);
      const status = input.status === "done" ? "is done" : input.status === "declined" ? "is something we can't do" : "has an update";
      await deliver(env, {
        orgId,
        kind: "provider_portal",
        to: sender.email,
        toName: sender.name,
        subject: `Your request: ${label}`,
        body: [`Hi ${sender.name.split(/\s+/)[0]},`, "", `Your request for ${p?.name ?? "your provider"} (${label}) ${status}.`, reply ? `\n${reply}` : null, "", `See all your requests: ${await companyAppUrl(env, orgId)}/provider#requests`].filter((l) => l !== null).join("\n"),
        subjectId: row.id,
        sentBy: byUserId,
      });
    }
  }
  return true;
}

// ---- Logins ---------------------------------------------------------------------

export async function loginsFor(d: DB, orgId: string, providerId?: string): Promise<ProviderLoginView[]> {
  const people = await d
    .select({ userId: users.id, name: users.name, email: users.email, googleSub: users.googleSub, createdAt: users.createdAt })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.role, "provider"), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  if (!people.length) return [];
  const links = await d
    .select({ userId: providerLogins.userId, id: providers.id, name: providers.name })
    .from(providerLogins)
    .innerJoin(providers, eq(providers.id, providerLogins.providerId))
    .where(eq(providerLogins.orgId, orgId));
  // Signed in at least once: a used sign-in link, Google, or a session now.
  const signedIn = new Set(
    (await d.select({ userId: signInLinks.userId }).from(signInLinks).innerJoin(users, eq(users.id, signInLinks.userId)).where(and(eq(users.orgId, orgId), eq(users.role, "provider"), isNotNull(signInLinks.usedAt)))).map((r) => r.userId),
  );
  for (const r of await d.select({ userId: sessions.userId }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(and(eq(users.orgId, orgId), eq(users.role, "provider")))) signedIn.add(r.userId);
  return people
    .map((p) => ({
      userId: p.userId,
      name: p.name,
      email: p.email,
      providers: links.filter((l) => l.userId === p.userId).map((l) => ({ id: l.id, name: l.name })),
      hasSignedIn: !!p.googleSub || signedIn.has(p.userId),
      invitedAt: p.createdAt ?? null,
    }))
    .filter((p) => !providerId || p.providers.some((x) => x.id === providerId));
}

/**
 * Adds a Provider login, or links an existing one to more Providers. Emails a welcome with the
 * sign-in page. Refuses an email that belongs to a manager, a Scribe or a Client login.
 */
export async function addLogin(env: Bindings, orgId: string, input: ProviderLoginInput, byUserId: string): Promise<{ userId: string; created: boolean; email: string }> {
  const d = db(env.DB);
  const ps = await d.select({ id: providers.id, name: providers.name }).from(providers).where(and(eq(providers.orgId, orgId), inArray(providers.id, input.providerIds)));
  if (ps.length !== new Set(input.providerIds).size) throw new PortalError("unknown_provider", "One of those providers no longer exists.", 404);
  const taken = await d.select({ id: users.id, orgId: users.orgId, role: users.role, removedAt: users.removedAt }).from(users).where(and(eq(users.orgId, orgId), eq(users.email, input.email))).get();
  if (taken && taken.role !== "provider") {
    throw new PortalError("email_taken", "Someone already signs in to Roster with that email. Use their own work email at the clinic.", 409);
  }
  const scribe = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.workEmail, input.email))).get();
  if (scribe) throw new PortalError("email_taken", "That email belongs to a Scribe. Use the provider's or clinic person's own email.", 409);
  if (await emailInOtherCompany(d, orgId, input.email)) throw new PortalError("email_taken", OTHER_COMPANY_EMAIL, 409);
  const userId = taken?.id ?? newId("usr");
  const created = !taken || !!taken.removedAt;
  if (taken) await d.update(users).set({ name: input.name, removedAt: null }).where(eq(users.id, userId));
  else await d.insert(users).values({ id: userId, orgId, email: input.email, name: input.name, role: "provider", googleSub: null });
  // A login brought back starts from the Providers named now.
  if (taken?.removedAt) await d.delete(providerLogins).where(eq(providerLogins.userId, userId));
  await d.insert(providerLogins).values(ps.map((p) => ({ userId, providerId: p.id, orgId }))).onConflictDoNothing();
  if (created) {
    const names = ps.map((p) => p.name).join(", ");
    await deliver(env, {
      orgId,
      kind: "provider_portal",
      to: input.email,
      toName: input.name,
      subject: "Your scribe schedule is now online",
      body: [
        `Hi ${input.name.split(/\s+/)[0]},`,
        "",
        `You can now see the scribe schedule for ${names}, see who your scribes are, and send us requests or feedback, all in one place.`,
        "",
        `Open ${await companyAppUrl(env, orgId)}/login and choose "Email me a sign-in link". Use this email address. No password needed.`,
      ].join("\n"),
      subjectId: userId,
      dedupeKey: `provider-welcome:${userId}:${nowIso().slice(0, 10)}`,
      sentBy: byUserId,
    });
  }
  return { userId, created, email: input.email };
}

/** Unlinks a Provider; a login left with no Providers is removed and signed out everywhere. */
export async function removeLogin(d: DB, orgId: string, providerId: string, userId: string): Promise<{ name: string; removed: boolean } | null> {
  const u = await d.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.id, userId), eq(users.orgId, orgId), eq(users.role, "provider"), isNull(users.removedAt))).get();
  if (!u) return null;
  const link = await d.select({ userId: providerLogins.userId }).from(providerLogins).where(and(eq(providerLogins.userId, userId), eq(providerLogins.providerId, providerId), eq(providerLogins.orgId, orgId))).get();
  if (!link) return null;
  await d.delete(providerLogins).where(and(eq(providerLogins.userId, userId), eq(providerLogins.providerId, providerId)));
  const left = await d.select({ p: providerLogins.providerId }).from(providerLogins).where(eq(providerLogins.userId, userId)).get();
  if (left) return { name: u.name, removed: false };
  await d.batch([d.delete(sessions).where(eq(sessions.userId, userId)), d.delete(signInLinks).where(eq(signInLinks.userId, userId)), d.update(users).set({ removedAt: nowIso() }).where(eq(users.id, userId))]);
  return { name: u.name, removed: true };
}

// ---- Email sign-in links ------------------------------------------------------------

/**
 * Emails a one-time sign-in link to a Provider login. Answers nothing about whether the email is
 * known, so the form can't be used to find out who has an account. Only Provider logins get links:
 * managers, Scribes and Client logins keep Google sign-in.
 */
export async function sendSignInLink(env: Bindings, email: string, opts: { orgId?: string | null } = {}, now = Date.now()): Promise<void> {
  const d = db(env.DB);
  // One email may be a Provider login in several companies (docs/adr/0067): on a company's own
  // address only that company's; elsewhere, a link for each, each pointing at its company's address.
  const rows = await d
    .select({ id: users.id, orgId: users.orgId, name: users.name, role: users.role, removedAt: users.removedAt, slug: schema.orgs.slug, orgName: schema.orgs.name, status: schema.orgs.status })
    .from(users)
    .innerJoin(schema.orgs, eq(schema.orgs.id, users.orgId))
    .where(opts.orgId ? and(eq(users.email, email), eq(users.orgId, opts.orgId)) : eq(users.email, email));
  for (const u of rows) {
    if (u.removedAt || u.role !== "provider" || !isOutsideLogin(u.role) || u.status !== "active") continue;
    const token = newToken();
    await d.insert(signInLinks).values({ id: await sha256Hex(token), userId: u.id, expiresAt: now + SIGN_IN_LINK_MINUTES * 60_000 });
    await deliver(env, {
      orgId: u.orgId,
      kind: "sign_in_link",
      to: email,
      toName: u.name,
      subject: `Your ${u.orgName} sign-in link`,
      body: [
        `Hi ${u.name.split(/\s+/)[0]},`,
        "",
        `Open this link to sign in to ${u.orgName}:`,
        `${companyUrl(env, u.slug)}/sign-in/link#${token}`,
        "",
        `It works once, for ${SIGN_IN_LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`,
      ].join("\n"),
      subjectId: u.id,
    });
  }
}

/** Uses a sign-in link once; returns the user id to start a session for, or null when it's used, expired or unknown. */
/** `orgId`: on a company's own address, only that company's link works there (null = any, single-address mode). */
export async function redeemSignInLink(d: DB, token: string, now = Date.now(), orgId: string | null = null): Promise<string | null> {
  const id = await sha256Hex(token);
  // Claim it in one statement, so the same link can't sign in twice at once.
  const claimed = await d
    .update(signInLinks)
    .set({ usedAt: new Date(now).toISOString() })
    .where(and(eq(signInLinks.id, id), isNull(signInLinks.usedAt), gte(signInLinks.expiresAt, now)))
    .returning({ userId: signInLinks.userId });
  const userId = claimed[0]?.userId;
  if (!userId) return null;
  const u = await d.select({ role: users.role, removedAt: users.removedAt, orgId: users.orgId }).from(users).where(eq(users.id, userId)).get();
  if (orgId && u?.orgId !== orgId) return null;
  return u && !u.removedAt && u.role === "provider" ? userId : null;
}
