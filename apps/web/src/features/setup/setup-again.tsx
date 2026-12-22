/**
 * Settings > Company: brings the setup checklist back after "Skip the rest" (docs/adr/0072).
 * Nothing shows for a company that never had setup, or that did every step.
 */
import { useNavigate } from "react-router";
import { ListChecks } from "lucide-react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/features/directory/shared";
import { useCan } from "@/lib/auth";
import { useSetup, useSetupActions } from "./api";

export function SetupAgainCard() {
  const v = useSetup().data;
  const { finish } = useSetupActions();
  const canEdit = useCan("settings");
  const navigate = useNavigate();
  const toast = useToast();
  const left = v?.steps.filter((s) => s.state !== "done").length ?? 0;
  if (!canEdit || !v?.finishedAt || !left) return null;
  return (
    <Card id="setup-again">
      <CardHeader>
        <CardTitle>Setup</CardTitle>
        <CardDescription>
          {left === 1 ? "1 setup step isn't done." : `${left} setup steps aren't done.`} Bring the checklist back to Today to finish.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          variant="outline"
          loading={finish.isPending}
          onClick={() => finish.mutate(false, { onSuccess: () => navigate("/today#setup"), onError: (e) => toast(errorMessage(e), "error") })}
        >
          <ListChecks /> Open setup again
        </Button>
      </CardContent>
    </Card>
  );
}
