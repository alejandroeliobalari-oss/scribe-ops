/**
 * Scribe portal: Me > Credentials (readiness WS3, docs/adr/0058). Every badge, training and
 * screening the managers track, with its expiry. Where they allow it, the scribe adds the date
 * (and a photo or PDF) themselves; it counts once a manager approves it.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck } from "lucide-react";
import {
  CREDENTIAL_DOCUMENT_ACCEPT,
  CREDENTIAL_DOCUMENT_MAX_BYTES,
  REQUIREMENT_STATE_LABELS,
  addMonthsIso,
  type PortalCredentialView,
  type PortalCredentials,
  type RequirementState,
} from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FileDrop } from "@/components/ui/file-drop";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { API_URL, ApiError, del, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { fmtDay, useLocale } from "@/lib/i18n";
import { patientInfoMessage } from "@/lib/patient-info";
import { orgToday } from "@/lib/org-zone";

// Same colors as the managers' view (features/people/scribe-panel.tsx), kept here so the portal doesn't load admin code.
const REQ_VARIANT: Record<RequirementState, "success" | "warning" | "destructive" | "outline"> = { ok: "success", expiring: "warning", expired: "destructive", missing: "outline" };

const KEY = liveKey("credential", "portal");
export const usePortalCredentials = () => useQuery({ queryKey: KEY, queryFn: () => get<PortalCredentials>("/api/portal/credentials") });

/** The API's own words when it has them ("Uploads aren't turned on yet..."). */
function credentialError(e: unknown): string {
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  const body = e instanceof ApiError ? (e.body as { error?: string; message?: string } | null) : null;
  if (body?.message) return body.message;
  if (body?.error === "file_required") return "Add a photo or PDF of it.";
  return "That didn't work. Check your connection and try again.";
}

async function send(input: { typeId: string; completedOn: string; expiresOn: string; file: File | null }) {
  const form = new FormData();
  form.set("typeId", input.typeId);
  form.set("completedOn", input.completedOn);
  if (input.expiresOn) form.set("expiresOn", input.expiresOn);
  if (input.file) {
    form.set("file", input.file);
    form.set("noPatientInfo", "true");
  }
  // No content-type header: the browser sets the multipart boundary.
  const res = await fetch(`${API_URL}/api/portal/credentials`, { method: "POST", body: form, credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return res.json();
}

export function CredentialsSection() {
  const q = usePortalCredentials();
  if (q.isPending) return <Skeleton className="h-32" />;
  if (!q.data?.credentials.length) return null;
  return (
    <section id="credentials" className="scroll-mt-32 space-y-2">
      <div>
        <h3 className="text-title-card font-semibold">Credentials</h3>
        <p className="text-muted-foreground text-xs">Badges, trainings and screenings on file, and when they expire. Dates and documents only, never results.</p>
      </div>
      <ul className="divide-y rounded-card border">
        {q.data.credentials.map((c) => (
          <CredentialRow key={c.typeId} c={c} uploadsOn={q.data.uploadsOn} />
        ))}
      </ul>
    </section>
  );
}

function CredentialRow({ c, uploadsOn }: { c: PortalCredentialView; uploadsOn: boolean }) {
  const locale = useLocale();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const day = (d: string) => fmtDay(locale, d, { month: "short", day: "numeric", year: "numeric" });
  const withdraw = useMutation({
    mutationFn: (id: string) => del(`/api/portal/credentials/submissions/${id}`),
    onSuccess: () => {
      toast("Taken back.");
      return qc.invalidateQueries({ queryKey: ["credential"] });
    },
    onError: (e) => toast(credentialError(e)),
  });
  const status = c.expiresOn ? `${c.state === "expired" ? "Expired" : "Expires"} ${day(c.expiresOn)}` : c.completedOn ? `Done ${day(c.completedOn)} · no expiry` : "Not on file";
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-stack">
        <span className="min-w-0 flex-1 text-sm font-medium">{c.name}</span>
        <Badge variant={REQ_VARIANT[c.state]}>{REQUIREMENT_STATE_LABELS[c.state]}</Badge>
      </div>
      <p className="text-muted-foreground text-xs">
        {status}
        {c.hasDocument ? " · document on file" : ""}
      </p>
      {c.pending && (
        <div className="bg-muted/40 flex flex-wrap items-center gap-stack rounded-control px-3 py-2 text-xs">
          <span className="flex-1">
            Waiting for approval: done {day(c.pending.completedOn)}
            {c.pending.expiresOn ? `, expires ${day(c.pending.expiresOn)}` : ""}
            {c.pending.fileName ? ` · ${c.pending.fileName}` : ""}
          </span>
          <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate(c.pending!.id)}>
            Take back
          </Button>
        </div>
      )}
      {c.declined && (
        <p className="text-destructive text-xs" role="status">
          Not approved{c.declined.reason ? `: ${c.declined.reason}` : "."} Send it again, or talk to your Chief Scribe.
        </p>
      )}
      {c.workerMayAdd && !open && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          {c.completedOn || c.pending ? "Add a newer one" : "Add it"}
          <span className="sr-only">: {c.name}</span>
        </Button>
      )}
      {!c.workerMayAdd && c.state !== "ok" && <p className="text-muted-foreground text-xs">Your Chief Scribe adds this one. Show it to them when it's done.</p>}
      {c.workerMayAdd && open && <CredentialForm c={c} uploadsOn={uploadsOn} onDone={() => setOpen(false)} />}
    </li>
  );
}

function CredentialForm({ c, uploadsOn, onDone }: { c: PortalCredentialView; uploadsOn: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const today = orgToday();
  const [completedOn, setCompletedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: send,
    onSuccess: () => {
      toast("Sent. It counts once a manager approves it.");
      onDone();
      return qc.invalidateQueries({ queryKey: ["credential"] });
    },
    onError: (e) => setProblem(credentialError(e)),
  });
  const auto = completedOn && c.renewalMonths ? addMonthsIso(completedOn, c.renewalMonths) : null;
  const needsFile = c.uploadRequired;
  const blocked = needsFile && !uploadsOn;
  const id = (k: string) => `cred-${c.typeId}-${k}`;
  return (
    <form
      className="space-y-3 rounded-control border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        if (!completedOn) return setProblem("Pick the date it was done.");
        if (needsFile && !file) return setProblem("Add a photo or PDF of it.");
        if (file && file.size > CREDENTIAL_DOCUMENT_MAX_BYTES) return setProblem("That file is over 10 MB. Try a smaller photo or PDF.");
        if (file && !confirmed) return setProblem("Tick the box to confirm the document has no patient information.");
        save.mutate({ typeId: c.typeId, completedOn, expiresOn, file });
      }}
    >
      <div className="grid gap-stack sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("done")}>Date done or issued</Label>
          <Input id={id("done")} type="date" max={today} value={completedOn} onChange={(e) => setCompletedOn(e.target.value)} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("expires")}>Expires (optional)</Label>
          <Input id={id("expires")} type="date" min={completedOn || undefined} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} aria-describedby={id("expires-hint")} />
          <p id={id("expires-hint")} className="text-muted-foreground text-xs">
            {c.renewalMonths ? `Leave empty and Roster uses ${c.renewalMonths} months${auto ? ` (${auto})` : ""}.` : "Leave empty if it doesn't expire."}
          </p>
        </div>
      </div>
      {uploadsOn ? (
        <div className="space-y-2">
          <span className="text-sm font-medium">{needsFile ? "Photo or PDF" : "Photo or PDF (optional)"}</span>
          <FileDrop file={file} onFile={setFile} accept={CREDENTIAL_DOCUMENT_ACCEPT} label="Choose a photo or PDF" hint="Up to 10 MB." />
          {file && (
            <>
              <NoPatientInfo />
              <label className="flex items-start gap-stack text-sm">
                <Checkbox className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                This document shows my {c.name} and contains no patient information.
              </label>
            </>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          {blocked ? "This one needs a document, and uploads aren't turned on yet. Show it to your Chief Scribe." : "Uploads aren't turned on yet, so send the date and show the document to your Chief Scribe."}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-stack">
        <Button type="submit" size="sm" loading={save.isPending} disabled={blocked}>
          <BadgeCheck /> Send for approval
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
