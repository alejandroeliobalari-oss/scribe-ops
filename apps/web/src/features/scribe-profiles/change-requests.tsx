/**
 * Scribe Change Requests (docs/adr/0023): the dialog a Chief Scribe confirms to send one, and
 * the card a Chief Scribe of that scribe's divisions approves or declines.
 */
import { useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Check, Send, X } from "lucide-react";
import type { ScribeChangeLine, ScribeChangeRequestView } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { patientInfoMessage } from "@/lib/patient-info";
import { ApiError } from "@/lib/api";
import { useDecideChangeRequest, useWithdrawChangeRequest } from "./api";

export function requestError(e: unknown): string {
  const p = patientInfoMessage(e);
  if (p) return p;
  if (e instanceof ApiError) {
    const body = e.body as { error?: string; message?: string } | null;
    if (body?.error === "no_changes") return "Nothing differs from what's on file. Change a field first.";
    if (body?.error === "already_decided") return "Someone already decided this request.";
    if (body?.error === "can_edit") return "You can change this scribe directly.";
  }
  return errorMessage(e);
}

/** "Phone: None → 555-0123" as a small table. */
export function ChangeLines({ lines }: { lines: ScribeChangeLine[] }) {
  return (
    <dl className="grid gap-inner text-sm">
      {lines.map((l) => (
        <div key={l.field} className="grid gap-x-stack sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{l.label}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-inner">
            <span className="text-muted-foreground line-through decoration-1">{l.from}</span>
            <ArrowRight className="text-muted-foreground size-3.5 shrink-0" aria-label="becomes" />
            <span className="font-medium">{l.to}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Confirm and send a Change Request: shows exactly what will be asked, and who decides. */
export function SendChangeRequestDialog({
  open,
  onOpenChange,
  scribeName,
  approvers,
  lines,
  sending,
  error,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scribeName: string;
  /** Who will decide, e.g. "Chief South" or "the Senior Chief Scribe". */
  approvers: string;
  lines: ScribeChangeLine[];
  sending: boolean;
  error: unknown;
  onSend: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="scq-title">
      <form
        className="grid gap-group"
        onSubmit={(e) => {
          e.preventDefault();
          onSend(note.trim());
        }}
      >
        <DialogHeader>
          <DialogTitle id="scq-title">Ask to change {scribeName}</DialogTitle>
          <DialogDescription>{scribeName} is in another division. {approvers} approves or declines it; nothing changes until then.</DialogDescription>
        </DialogHeader>
        <ChangeLines lines={lines} />
        <div className="grid gap-inner">
          <Label htmlFor="scq-note">Why (optional)</Label>
          <Textarea id="scq-note" rows={3} placeholder="e.g. Trained at Central ED last week." value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <NoPatientInfo value={note} />
        {!!error && (
          <p role="alert" className="text-destructive text-sm">
            {requestError(error)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" loading={sending}>
            <Send /> Send request
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

const STATUS: Record<ScribeChangeRequestView["status"], { label: string; variant: "warning" | "success" | "secondary" | "destructive" }> = {
  pending: { label: "Waiting", variant: "warning" },
  approved: { label: "Approved", variant: "success" },
  declined: { label: "Declined", variant: "destructive" },
  withdrawn: { label: "Withdrawn", variant: "secondary" },
};

export function ChangeRequestCard({ request: r, showScribe = true }: { request: ScribeChangeRequestView; showScribe?: boolean }) {
  const toast = useToast();
  const decide = useDecideChangeRequest();
  const withdraw = useWithdrawChangeRequest();
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const s = STATUS[r.status];
  return (
    <Card className="py-0" data-testid="change-request">
      <CardContent className="grid gap-stack px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-stack font-medium">
              {showScribe ? (
                <Link to={`/scribes/${r.scribeId}`} className="hover:underline">
                  {r.scribeName}
                </Link>
              ) : (
                "Change request"
              )}
              {r.divisionNames.map((n) => (
                <Badge key={n} variant="secondary">
                  {n}
                </Badge>
              ))}
              <Badge variant={s.variant}>{s.label}</Badge>
            </div>
            <p className="text-muted-foreground text-xs">
              {r.mine ? "You asked" : `${r.requestedBy.name} asked`} · {formatDateTime(r.createdAt)}
            </p>
          </div>
          {r.canDecide && !declining && (
            <div className="flex gap-stack">
              <Button
                size="sm"
                loading={decide.isPending && decide.variables?.approve}
                onClick={() => decide.mutate({ id: r.id, approve: true, note: "" }, { onSuccess: () => toast(`${r.scribeName} updated`) })}
              >
                <Check /> Approve
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDeclining(true)}>
                <X /> Decline
              </Button>
            </div>
          )}
          {r.mine && r.status === "pending" && !r.canDecide && (
            <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate(r.id, { onSuccess: () => toast("Request withdrawn") })}>
              Withdraw
            </Button>
          )}
        </div>
        <ChangeLines lines={r.lines} />
        {r.note && <p className="bg-muted/50 rounded-control px-3 py-2 text-sm">“{r.note}”</p>}
        {r.decidedBy && r.status !== "withdrawn" && (
          <p className="text-muted-foreground text-xs">
            {r.status === "approved" ? "Approved" : "Declined"} by {r.decidedBy.name}
            {r.decidedAt ? ` · ${formatDateTime(r.decidedAt)}` : ""}
            {r.decisionNote ? `: “${r.decisionNote}”` : ""}
          </p>
        )}
        {declining && (
          <form
            className="grid gap-stack"
            onSubmit={(e) => {
              e.preventDefault();
              decide.mutate({ id: r.id, approve: false, note: note.trim() }, { onSuccess: () => (toast("Declined. Nothing changed."), setDeclining(false)) });
            }}
          >
            <Label htmlFor={`decline-${r.id}`}>Tell {r.requestedBy.name} why (optional)</Label>
            <Textarea id={`decline-${r.id}`} rows={2} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
            <NoPatientInfo value={note} />
            <div className="flex gap-stack">
              <Button type="submit" size="sm" variant="destructive" loading={decide.isPending}>
                Decline
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDeclining(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
        {(decide.isError || withdraw.isError) && (
          <p role="alert" className="text-destructive text-sm">
            {requestError(decide.error ?? withdraw.error)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
