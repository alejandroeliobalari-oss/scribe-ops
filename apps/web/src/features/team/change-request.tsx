/**
 * "Suggest a change": Chief Scribes can't edit Sites, Providers or Scribes, so they describe
 * the change (e.g. "Dr. Patel now works Tue/Thu only") and it lands as a Task for the senior
 * roles (docs/adr/0011).
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MessageSquarePlus } from "lucide-react";
import type { ChangeRequestInput } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { post } from "@/lib/api";
import { errorMessage } from "@/features/directory/shared";

type Target =
  | { about: "provider"; providerId: string; name: string }
  | { about: "scribe"; scribeId: string; name: string }
  | { about: "site"; siteId: string; name: string }
  | { about: "other" };

const PLACEHOLDER: Record<Target["about"], string> = {
  provider: "e.g. Now works Tuesdays and Thursdays only, starting Jan 5. Moved from North Clinic to the ED.",
  scribe: "e.g. Trained at Central ED as of last week. New phone number.",
  site: "e.g. New address, or the clinic now opens at 7 AM.",
  other: "What should change, and from when?",
};

export function SuggestChangeButton({ target, size = "default", variant = "outline" }: { target: Target; size?: "default" | "sm"; variant?: "outline" | "ghost" }) {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState("");
  const toast = useToast();
  const name = target.about === "other" ? null : target.name;
  const send = useMutation({
    mutationFn: () => {
      const { about } = target;
      const body: ChangeRequestInput = {
        about,
        details: details.trim(),
        providerId: target.about === "provider" ? target.providerId : null,
        scribeId: target.about === "scribe" ? target.scribeId : null,
        siteId: target.about === "site" ? target.siteId : null,
      };
      return post("/api/tasks/change-requests", body);
    },
    onSuccess: () => {
      toast("Sent. It's now a task for the Senior Chief Scribe.");
      setDetails("");
      setOpen(false);
    },
  });
  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}>
        <MessageSquarePlus /> Suggest a change
      </Button>
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby="cr-title">
        <form
          className="grid gap-group"
          onSubmit={(e) => {
            e.preventDefault();
            if (details.trim()) send.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle id="cr-title">{name ? `Suggest a change to ${name}` : "Suggest a change"}</DialogTitle>
            <DialogDescription>Only senior roles edit sites, providers and scribes. Your note becomes a task for them.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-inner">
            <Label htmlFor="cr-details">What changed?</Label>
            <Textarea id="cr-details" autoFocus rows={4} placeholder={PLACEHOLDER[target.about]} value={details} onChange={(e) => setDetails(e.target.value)} />
          </div>
          <NoPatientInfo value={details} />
          {send.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(send.error)}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={!details.trim()} loading={send.isPending}>Send to Senior Chief</Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
