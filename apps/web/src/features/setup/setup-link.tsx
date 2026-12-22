/**
 * The way back to setup from an empty page (docs/adr/0072). Shows only while the company is
 * setting up and this person can (me.settingUp), so nobody else's empty pages change.
 */
import { Link } from "react-router";
import { ListChecks } from "lucide-react";
import type { SetupStepId } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useMeMaybe } from "@/lib/auth";

export function SetupLink({ step }: { step: SetupStepId }) {
  if (!useMeMaybe()?.settingUp) return null;
  return (
    <Button asChild variant="outline">
      <Link to={`/today?setup=${step}#setup`}>
        <ListChecks /> Back to setup
      </Link>
    </Button>
  );
}
