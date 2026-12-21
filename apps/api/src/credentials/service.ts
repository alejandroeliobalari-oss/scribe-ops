/**
 * Credentials (readiness WS3, docs/adr/0058): workers add their own badges, trainings and
 * screenings in the portal, with a photo or PDF when the Credential Type needs one; a manager who
 * may edit that worker approves or declines it. Only approved entries live in scribe_requirements,
 * so only approved, unexpired credentials count anywhere in Roster. Documents sit in the DOCS R2
 * bucket; without one (the live site today) uploads are off and dates-only entries still work.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  canEditScribe,
  CREDENTIAL_DOCUMENT_MAX_BYTES,
  CREDENTIAL_DOCUMENT_TYPES,
  expiryFor,
  requirementState,
  type CredentialSubmissionStatus,
  type CredentialSubmissionView,
  type PortalCredentials,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { listRequirementTypes } from "../attendance/people";
import { visibleScribeIds } from "../clients/wall";
import { divisionIdsBy, chiefsOf } from "../scribe-profiles/service";
import { cleanFileName } from "../routes/documents";
import { assertUploadHasNoPatientInfo } from "../ops/patient-info";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import type { Bindings, SessionUser } from "../env";

const { credentialSubmissions: cs, scribeRequirements: sr, requirementTypes: rt, scribes } = schema;

export type Fail = { ok: false; status: 400 | 403 | 404 | 409 | 413 | 415 | 422 | 503; error: string; message?: string };

// ---- Portal -------------------------------------------------------------------

/** Every Credential Type with my approved entry, what's waiting, and the last decline. */
export async function portalCredentials(env: Bindings, orgId: string, scribeId: string, today: string): Promise<PortalCredentials> {
  const d = db(env.DB);
  const [types, have, subs] = await Promise.all([
    listRequirementTypes(d, orgId),
    d.select().from(sr).where(and(eq(sr.orgId, orgId), eq(sr.scribeId, scribeId))),
    d.select().from(cs).where(and(eq(cs.orgId, orgId), eq(cs.scribeId, scribeId), inArray(cs.status, ["pending", "declined"]))).orderBy(desc(cs.createdAt)),
  ]);
  const byType = new Map(have.map((r) => [r.typeId, r]));
  return {
    uploadsOn: !!env.DOCS,
    credentials: types.map((t) => {
      const r = byType.get(t.id) ?? null;
      const pending = subs.find((s) => s.typeId === t.id && s.status === "pending") ?? null;
      const declined = subs.find((s) => s.typeId === t.id && s.status === "declined" && (!r?.updatedAt || (s.decidedAt ?? "") > r.updatedAt)) ?? null;
      return {
        typeId: t.id,
        name: t.name,
        state: requirementState(r, t.remindDaysBefore, today),
        completedOn: r?.completedOn ?? null,
        expiresOn: r?.expiresOn ?? null,
        renewalMonths: t.renewalMonths,
        remindDaysBefore: t.remindDaysBefore,
        hasDocument: !!r?.r2Key,
        workerMayAdd: t.workerMayAdd,
        uploadRequired: t.uploadRequired,
        pending: pending ? { id: pending.id, completedOn: pending.completedOn, expiresOn: pending.expiresOn, fileName: pending.fileName, submittedAt: pending.createdAt } : null,
        declined: !pending && declined ? { reason: declined.reason, decidedAt: declined.decidedAt! } : null,
      };
    }),
  };
}

export interface SubmitInput {
  typeId: string;
  completedOn: string;
  expiresOn?: string | null;
  file: File | null;
}

/**
 * A worker's own entry. Replaces one still waiting for the same type (the newest wins), keeps
 * the approved one counting until a manager approves this, and tells the managers who decide.
 */
export async function submitCredential(env: Bindings, user: SessionUser, scribeId: string, input: SubmitInput, today: string): Promise<{ ok: true; id: string } | Fail> {
  const d = db(env.DB);
  const orgId = user.orgId;
  const type = await d.select().from(rt).where(and(eq(rt.id, input.typeId), eq(rt.orgId, orgId))).get();
  if (!type) return { ok: false, status: 404, error: "not_found" };
  if (!type.workerMayAdd) return { ok: false, status: 403, error: "managers_only", message: "Your managers add this one. Give it to your Chief Scribe." };
  if (input.completedOn > today) return { ok: false, status: 400, error: "date_in_future", message: "The date it was done can't be in the future." };
  const expiresOn = input.expiresOn ?? expiryFor(input.completedOn, type.renewalMonths);
  if (expiresOn && expiresOn < today) return { ok: false, status: 400, error: "already_expired", message: "That one has already expired. Add the renewed one." };

  let file: { r2Key: string; fileName: string; contentType: string; sizeBytes: number } | null = null;
  if (input.file) {
    if (!env.DOCS) return { ok: false, status: 503, error: "uploads_off", message: "Uploads aren't turned on yet. Show the document to your Chief Scribe." };
    const f = input.file;
    if (f.size === 0) return { ok: false, status: 400, error: "empty_file" };
    if (f.size > CREDENTIAL_DOCUMENT_MAX_BYTES) return { ok: false, status: 413, error: "file_too_large", message: "That file is over 10 MB. Try a smaller photo or PDF." };
    const contentType = f.type || "application/octet-stream";
    if (!(CREDENTIAL_DOCUMENT_TYPES as readonly string[]).includes(contentType)) return { ok: false, status: 415, error: "unsupported_type", message: "Send a photo (JPEG, PNG, HEIC) or a PDF." };
    // Patient-info guard on the name and any readable text (docs/adr/0015); throws a 422.
    await assertUploadHasNoPatientInfo(f);
    file = { r2Key: "", fileName: cleanFileName(f.name), contentType, sizeBytes: f.size };
  } else if (type.uploadRequired) {
    return env.DOCS
      ? { ok: false, status: 400, error: "file_required", message: "Add a photo or PDF of it." }
      : { ok: false, status: 503, error: "uploads_off", message: "This one needs a document, and uploads aren't turned on yet. Show it to your Chief Scribe." };
  }

  const id = newId("crs");
  if (file && input.file) {
    file.r2Key = `${orgId}/credentials/${scribeId}/${id}/${file.fileName}`;
    await env.DOCS!.put(file.r2Key, input.file.stream(), { httpMetadata: { contentType: file.contentType } });
  }
  // One waiting entry per type: an earlier one is withdrawn (and its file removed).
  const earlier = await d.select({ id: cs.id, r2Key: cs.r2Key }).from(cs).where(and(eq(cs.orgId, orgId), eq(cs.scribeId, scribeId), eq(cs.typeId, type.id), eq(cs.status, "pending")));
  try {
    await d.insert(cs).values({ id, orgId, scribeId, typeId: type.id, completedOn: input.completedOn, expiresOn, ...(file ?? {}), status: "pending" });
  } catch (e) {
    if (file) await env.DOCS!.delete(file.r2Key);
    throw e;
  }
  if (earlier.length) {
    await d.update(cs).set({ status: "withdrawn", decidedAt: nowIso() }).where(inArray(cs.id, earlier.map((e) => e.id)));
    const keys = earlier.flatMap((e) => (e.r2Key ? [e.r2Key] : []));
    if (keys.length && env.DOCS) await env.DOCS.delete(keys);
  }
  const s = await d.select({ name: scribes.name }).from(scribes).where(eq(scribes.id, scribeId)).get();
  await tellDeciders(env, orgId, scribeId, {
    kind: "credential_submitted",
    title: `${s?.name ?? "A scribe"} added their ${type.name}`,
    body: `Done on ${input.completedOn}${expiresOn ? `, expires ${expiresOn}` : ""}. It counts once you approve it.`,
    link: "/approvals",
    dedupeKey: `cred:${id}`,
  });
  return { ok: true, id };
}

/** A worker takes back an entry still waiting. */
export async function withdrawSubmission(env: Bindings, orgId: string, scribeId: string, id: string): Promise<boolean> {
  const d = db(env.DB);
  const res = await d
    .update(cs)
    .set({ status: "withdrawn", decidedAt: nowIso() })
    .where(and(eq(cs.id, id), eq(cs.orgId, orgId), eq(cs.scribeId, scribeId), eq(cs.status, "pending")))
    .returning({ r2Key: cs.r2Key });
  if (!res[0]) return false;
  if (res[0].r2Key && env.DOCS) await env.DOCS.delete(res[0].r2Key);
  return true;
}

/** Senior roles, plus the Chief Scribes of the worker's Divisions. */
async function tellDeciders(env: Bindings, orgId: string, scribeId: string, n: { kind: "credential_submitted"; title: string; body: string; link: string; dedupeKey: string }) {
  const d = db(env.DB);
  const divisions = (await divisionIdsBy(d, [scribeId])).get(scribeId) ?? [];
  const chiefs = await chiefsOf(d, orgId, divisions);
  await notify(env, { orgId, to: SENIOR_MANAGERS, ...n });
  if (chiefs.length) await notify(env, { orgId, to: { userIds: chiefs.map((c) => c.userId) }, ...n });
}

// ---- Managers -----------------------------------------------------------------

/** Which of these Scribes may this manager decide for? Same rule as editing them (docs/adr/0023), inside the client wall. */
async function decidable(d: DB, u: SessionUser, scribeIds: string[]): Promise<Set<string>> {
  if (!scribeIds.length) return new Set();
  const [seen, divs] = await Promise.all([visibleScribeIds(d, u), divisionIdsBy(d, scribeIds)]);
  return new Set(scribeIds.filter((id) => (seen === "all" || seen.has(id)) && canEditScribe(u.role, u.divisionIds, divs.get(id) ?? [])));
}

export async function listSubmissions(env: Bindings, u: SessionUser, status: CredentialSubmissionStatus, today: string): Promise<CredentialSubmissionView[]> {
  const d = db(env.DB);
  const rows = await d
    .select({ s: cs, scribeName: scribes.name, typeName: rt.name, remind: rt.remindDaysBefore })
    .from(cs)
    .innerJoin(scribes, eq(scribes.id, cs.scribeId))
    .innerJoin(rt, eq(rt.id, cs.typeId))
    .where(and(eq(cs.orgId, u.orgId), eq(cs.status, status)))
    .orderBy(status === "pending" ? asc(cs.createdAt) : desc(cs.decidedAt))
    .limit(300);
  const ok = await decidable(d, u, [...new Set(rows.map((r) => r.s.scribeId))]);
  const mine = rows.filter((r) => ok.has(r.s.scribeId));
  const current = mine.length
    ? await d.select().from(sr).where(and(eq(sr.orgId, u.orgId), inArray(sr.scribeId, [...new Set(mine.map((r) => r.s.scribeId))])))
    : [];
  return mine.map(({ s, scribeName, typeName, remind }) => {
    const cur = current.find((c) => c.scribeId === s.scribeId && c.typeId === s.typeId) ?? null;
    return {
      id: s.id,
      scribeId: s.scribeId,
      scribeName,
      typeId: s.typeId,
      typeName,
      completedOn: s.completedOn,
      expiresOn: s.expiresOn,
      fileName: s.fileName,
      status: s.status,
      reason: s.reason,
      submittedAt: s.createdAt,
      decidedAt: s.decidedAt,
      current: { completedOn: cur?.completedOn ?? null, expiresOn: cur?.expiresOn ?? null, state: requirementState(cur, remind, today) },
    };
  });
}

async function loadForDecision(d: DB, u: SessionUser, id: string) {
  const s = await d.select().from(cs).where(and(eq(cs.id, id), eq(cs.orgId, u.orgId))).get();
  if (!s) return { ok: false as const, status: 404 as const, error: "not_found" };
  if (!(await decidable(d, u, [s.scribeId])).has(s.scribeId)) return { ok: false as const, status: 403 as const, error: "not_your_scribe", message: "Only a manager of this scribe's division can decide this." };
  if (s.status !== "pending") return { ok: false as const, status: 409 as const, error: "already_decided" };
  return { ok: true as const, s };
}

/** Approve: the entry (and its document) becomes the credential on file; the old document is removed. */
export async function decideSubmission(env: Bindings, u: SessionUser, id: string, approve: boolean, reason: string | null): Promise<{ ok: true; scribeId: string } | Fail> {
  const d = db(env.DB);
  const got = await loadForDecision(d, u, id);
  if (!got.ok) return got;
  const s = got.s;
  const now = nowIso();
  // Guard on status so two managers deciding at once can't both win.
  const res = await d
    .update(cs)
    .set({ status: approve ? "approved" : "declined", reason: approve ? null : reason || null, decidedBy: u.userId, decidedAt: now })
    .where(and(eq(cs.id, id), eq(cs.status, "pending")))
    .returning({ id: cs.id });
  if (!res[0]) return { ok: false, status: 409, error: "already_decided" };
  const type = await d.select({ name: rt.name }).from(rt).where(eq(rt.id, s.typeId)).get();
  if (approve) {
    const old = await d.select({ r2Key: sr.r2Key }).from(sr).where(and(eq(sr.scribeId, s.scribeId), eq(sr.typeId, s.typeId))).get();
    const values = {
      completedOn: s.completedOn,
      expiresOn: s.expiresOn,
      updatedBy: u.userId,
      updatedAt: now,
      source: "worker" as const,
      r2Key: s.r2Key,
      fileName: s.fileName,
      contentType: s.contentType,
      sizeBytes: s.sizeBytes,
    };
    await d.insert(sr).values({ id: newId("srq"), orgId: u.orgId, scribeId: s.scribeId, typeId: s.typeId, ...values }).onConflictDoUpdate({ target: [sr.scribeId, sr.typeId], set: values });
    if (old?.r2Key && old.r2Key !== s.r2Key && env.DOCS) await env.DOCS.delete(old.r2Key);
  } else if (s.r2Key && env.DOCS) {
    // A declined document isn't kept (docs/adr/0058): the worker sends a better one.
    await env.DOCS.delete(s.r2Key);
    await d.update(cs).set({ r2Key: null }).where(eq(cs.id, id));
  }
  await notify(env, {
    orgId: u.orgId,
    to: { scribeIds: [s.scribeId] },
    kind: "credential_decided",
    title: approve ? `Your ${type?.name ?? "credential"} is approved` : `Your ${type?.name ?? "credential"} wasn't approved`,
    body: approve ? (s.expiresOn ? `It's on file until ${s.expiresOn}.` : "It's on file.") : reason || "Check it and send it again, or talk to your Chief Scribe.",
    link: "/me#credentials",
    dedupeKey: `cred-decided:${id}`,
  });
  return { ok: true, scribeId: s.scribeId };
}

/** The R2 key of a submission's document, if this manager may see it. */
export async function submissionFile(d: DB, u: SessionUser, id: string) {
  const s = await d.select().from(cs).where(and(eq(cs.id, id), eq(cs.orgId, u.orgId))).get();
  if (!s?.r2Key || !(await decidable(d, u, [s.scribeId])).has(s.scribeId)) return null;
  return { r2Key: s.r2Key, fileName: s.fileName ?? "document", contentType: s.contentType ?? "application/octet-stream", sizeBytes: s.sizeBytes ?? 0 };
}

/** The approved document of a credential, for a manager who sees this Scribe. */
export async function credentialFile(d: DB, u: SessionUser, scribeId: string, typeId: string) {
  const seen = await visibleScribeIds(d, u);
  if (seen !== "all" && !seen.has(scribeId)) return null;
  const r = await d.select().from(sr).where(and(eq(sr.orgId, u.orgId), eq(sr.scribeId, scribeId), eq(sr.typeId, typeId))).get();
  if (!r?.r2Key) return null;
  return { r2Key: r.r2Key, fileName: r.fileName ?? "document", contentType: r.contentType ?? "application/octet-stream", sizeBytes: r.sizeBytes ?? 0 };
}

/** True when a stored file's key is under this company's prefix (`<orgId>/...`, docs/adr/0069). */
export const fileOfOrg = (r2Key: string, orgId: string): boolean => !!orgId && r2Key.startsWith(`${orgId}/`) && !r2Key.includes("..");

/**
 * Streams a stored document, never cached, never sniffed. Every key starts with the company's id;
 * a key of another company is never served, whatever row pointed at it (docs/adr/0069).
 */
export async function serveFile(env: Bindings, orgId: string, f: { r2Key: string; fileName: string; contentType: string; sizeBytes: number }, inline: boolean): Promise<Response | null> {
  if (!fileOfOrg(f.r2Key, orgId)) return null;
  const obj = await env.DOCS?.get(f.r2Key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      "content-type": f.contentType,
      ...(f.sizeBytes ? { "content-length": String(f.sizeBytes) } : {}),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${f.fileName.replace(/"/g, "")}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Files to remove from storage when a Credential Type is deleted (rows go by cascade). */
export async function filesOfType(d: DB, orgId: string, typeId: string): Promise<string[]> {
  const [a, b] = await Promise.all([
    d.select({ k: sr.r2Key }).from(sr).where(and(eq(sr.orgId, orgId), eq(sr.typeId, typeId))),
    d.select({ k: cs.r2Key }).from(cs).where(and(eq(cs.orgId, orgId), eq(cs.typeId, typeId))),
  ]);
  return [...a, ...b].flatMap((r) => (r.k ? [r.k] : []));
}
