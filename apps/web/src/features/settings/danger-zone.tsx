/**
 * STG7: the actions that can't be undone, together in one outlined section at the bottom of
 * Settings: delete a Division and remove a manager's access. Each asks first and names what
 * happens. (Removing departed scribes' personal details stays with its schedule under People.)
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { TeamMemberView } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ApiError, del, get } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { errorMessage } from "@/features/directory/shared";
import { useDivisions } from "@/features/team/team-settings";

const message = (e: unknown) => ((e instanceof ApiError && (e.body as { message?: string } | null)?.message) || errorMessage(e));

export function DangerZone() {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const divisions = useDivisions();
  const members = useQuery({ queryKey: liveKey("team"), queryFn: () => get<TeamMemberView[]>("/api/team/members") });
  const [divisionId, setDivisionId] = useState("");
  const [userId, setUserId] = useState("");
  const removeDivision = useMutation({ mutationFn: (id: string) => del(`/api/team/divisions/${id}`) });
  const removeMember = useMutation({ mutationFn: (id: string) => del(`/api/team/members/${id}`) });
  const division = divisions.data?.find((d) => d.id === divisionId);
  // Same rule as the API: nobody removes themselves; only a Senior Account Manager removes another.
  const removable = (members.data ?? []).filter((m) => m.userId !== me.userId && (m.role !== "account_manager" || me.role === "account_manager"));
  const member = removable.find((m) => m.userId === userId);

  return (
    <section aria-labelledby="danger-h" className="border-destructive/40 rounded-card space-y-5 border-2 border-dashed p-4 sm:p-5">
      <div>
        <h2 id="danger-h" className="text-title-section text-destructive font-semibold">
          Danger zone
        </h2>
        <p className="text-sm">These can't be undone from here. Each one asks first.</p>
      </div>

      <div className="grid max-w-form justify-items-start gap-stack">
        <Field className="w-full" label="Delete a division" hint="Its providers stay but leave the division, so only senior roles see them until you move them. Its Chief Scribes lose access to them.">
          <NativeSelect value={divisionId} onChange={(e) => setDivisionId(e.target.value)} className="w-full">
            <NativeSelectOption value="">Choose a division</NativeSelectOption>
            {divisions.data?.map((d) => (
              <NativeSelectOption key={d.id} value={d.id}>
                {d.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button
          variant="outline"
          className="text-destructive"
          disabled={!division}
          loading={removeDivision.isPending}
          onClick={async () =>
            division &&
            (await confirm({ title: `Delete ${division.name}?`, description: `Its ${division.providerIds.length} provider${division.providerIds.length === 1 ? "" : "s"} leave the division, and its ${division.chiefs.length} Chief Scribe${division.chiefs.length === 1 ? "" : "s"} lose access to them. This can't be undone.`, confirmLabel: "Delete division", destructive: true })) &&
            removeDivision.mutate(division.id, { onSuccess: () => (setDivisionId(""), toast(`${division.name} deleted.`)), onError: (e) => toast(message(e)) })
          }
        >
          Delete division
        </Button>
      </div>

      <div className="grid max-w-form justify-items-start gap-stack">
        <Field className="w-full" label="Remove a manager's access" hint="They're signed out and can't sign in again unless you add them back. Their history stays.">
          <NativeSelect value={userId} onChange={(e) => setUserId(e.target.value)} className="w-full">
            <NativeSelectOption value="">Choose a manager</NativeSelectOption>
            {removable.map((m) => (
              <NativeSelectOption key={m.userId} value={m.userId}>
                {m.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button
          variant="outline"
          className="text-destructive"
          disabled={!member}
          loading={removeMember.isPending}
          onClick={async () =>
            member &&
            (await confirm({ title: `Remove ${member.name}?`, description: "They're signed out and can't sign in again unless you add them back.", confirmLabel: "Remove access", destructive: true })) &&
            removeMember.mutate(member.userId, { onSuccess: () => (setUserId(""), toast(`${member.name} removed.`)), onError: (e) => toast(message(e)) })
          }
        >
          Remove access
        </Button>
      </div>
    </section>
  );
}
