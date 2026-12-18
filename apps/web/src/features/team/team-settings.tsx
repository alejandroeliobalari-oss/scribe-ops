/**
 * Settings > Team: Divisions and the managers who run them (docs/adr/0011).
 * Senior roles add Divisions, invite Chief Scribes and pick their Divisions. Providers are put
 * in a Division on the Providers page; Sites are shared by every Division.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, UserPlus, X } from "lucide-react";
import {
  MANAGER_ROLES,
  ROLE_LABELS,
  canAssignRole,
  seesAllDivisions,
  type DivisionView,
  type ManagerRole,
  type TeamMemberInput,
  type TeamMemberView,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, del, get, patch, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import type { DirectoryProvider } from "@scribe-ops/shared";
import { errorMessage, Field } from "@/features/directory/shared";

export function useDivisions() {
  return useQuery({ queryKey: liveKey("division"), queryFn: () => get<DivisionView[]>("/api/team/divisions") });
}

const message = (e: unknown) => {
  if (e instanceof ApiError) {
    const m = (e.body as { message?: string } | null)?.message;
    if (m) return m;
  }
  return errorMessage(e);
};

export function TeamSettings() {
  return (
    <section className="space-y-4">
      <h2 id="team" className="scroll-mt-6 text-title-section font-semibold">Team</h2>
      <DivisionsCard />
      <MembersCard />
    </section>
  );
}

function DivisionsCard() {
  const divisions = useDivisions();
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const create = useMutation({ mutationFn: () => post("/api/team/divisions", { name: name.trim() }), onSuccess: () => (setName(""), toast("Division added")) });
  const rename = useMutation({ mutationFn: (v: { id: string; name: string }) => patch(`/api/team/divisions/${v.id}`, { name: v.name.trim() }), onSuccess: () => setEditing(null) });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/team/divisions/${id}`), onSuccess: () => toast("Division deleted") });
  const unassigned = (providers.data ?? []).filter((p) => !p.divisionId).length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Divisions</CardTitle>
        <CardDescription>
          A division is a group of providers. Each Chief Scribe sees only their divisions' providers and those providers' shifts, at any location.
          Set a provider's division on the Providers page.
          {unassigned > 0 && ` ${unassigned} ${unassigned === 1 ? "provider isn't" : "providers aren't"} in a division yet, so only senior roles see them.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex flex-wrap gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input aria-label="New division name" placeholder="New division, e.g. North" value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 basis-48 sm:max-w-xs" />
          <Button type="submit" variant="outline" disabled={!name.trim()} loading={create.isPending}>
            <Plus /> Add division
          </Button>
        </form>
        {(create.isError || rename.isError || remove.isError) && <p role="alert" className="text-destructive text-sm">{message(create.error ?? rename.error ?? remove.error)}</p>}
        {divisions.isPending && <Skeleton className="h-6" />}
        {divisions.isError && <QueryError message="Couldn't load divisions." onRetry={() => divisions.refetch()} />}
        {divisions.data?.length === 0 && <p className="text-sm">No divisions yet.</p>}
        <ul className="divide-y rounded-control border">
          {divisions.data?.map((d) => (
            <li key={d.id} className="flex items-center gap-stack px-3 py-row">
              {editing?.id === d.id ? (
                <form
                  className="flex flex-1 gap-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (editing.name.trim()) rename.mutate(editing);
                  }}
                >
                  <Input aria-label="Division name" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <Button type="submit" size="sm" loading={rename.isPending}>Save</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{d.name}</div>
                    <div className="text-muted-foreground truncate text-xs">
                      {d.chiefs.length ? d.chiefs.map((c) => c.name).join(", ") : "No Chief Scribe"} ·{" "}
                      {d.providerIds.length ? `${d.providerIds.length} ${d.providerIds.length === 1 ? "provider" : "providers"}` : "No providers"}
                    </div>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label={`Rename ${d.name}`} onClick={() => setEditing({ id: d.id, name: d.name })}>
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${d.name}`}
                    onClick={async () =>
                      (await confirm({
                        title: `Delete ${d.name}?`,
                        description: "Its providers stay, but leave the division, so only senior roles see them until you move them. Its Chief Scribes lose access to them.",
                        confirmLabel: "Delete division",
                        destructive: true,
                      })) && remove.mutate(d.id)
                    }
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function MembersCard() {
  const me = useMe();
  const members = useQuery({ queryKey: liveKey("team"), queryFn: () => get<TeamMemberView[]>("/api/team/members") });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const divisions = useDivisions();
  const divName = new Map((divisions.data ?? []).map((d) => [d.id, d.name]));

  return (
    <Card>
      <CardHeader className="grid-cols-[1fr_auto]">
        <div className="grid gap-inner">
          <CardTitle>Managers</CardTitle>
          <CardDescription>People who sign in to this app. They sign in with Google using the email you add here. Scribes are invited from the Scribes page.</CardDescription>
        </div>
        {editing !== "new" && (
          <Button variant="outline" onClick={() => setEditing("new")}>
            <UserPlus /> Add manager
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {editing === "new" && <MemberForm onDone={() => setEditing(null)} />}
        {members.isPending && <Skeleton className="h-6" />}
        {members.isError && <QueryError message="Couldn't load the team." onRetry={() => members.refetch()} />}
        <ul className="divide-y rounded-control border">
          {members.data?.map((m) =>
            editing === m.userId ? (
              <li key={m.userId} className="p-3">
                <MemberForm member={m} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={m.userId} className="flex items-center gap-stack px-3 py-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-stack">
                    <span className="font-medium">{m.name}</span>
                    <Badge variant="secondary">{ROLE_LABELS[m.role]}</Badge>
                    {m.userId === me.userId && <span className="text-muted-foreground text-xs">You</span>}
                    {!m.hasSignedIn && <span className="text-muted-foreground text-xs">Hasn't signed in yet</span>}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {m.email}
                    {m.role === "chief_scribe" &&
                      ` · ${m.divisionIds.length ? m.divisionIds.map((id) => divName.get(id) ?? "").filter(Boolean).join(", ") : "No divisions yet"}`}
                    {seesAllDivisions(m.role) && " · All divisions"}
                  </div>
                </div>
                {m.userId === me.userId || m.role !== "account_manager" || me.role === "account_manager" ? (
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${m.name}`} onClick={() => setEditing(m.userId)}>
                    <Pencil />
                  </Button>
                ) : null}
              </li>
            ),
          )}
        </ul>
      </CardContent>
    </Card>
  );
}

function MemberForm({ member, onDone }: { member?: TeamMemberView; onDone: () => void }) {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const divisions = useDivisions();
  const [form, setForm] = useState<TeamMemberInput>({
    name: member?.name ?? "",
    email: member?.email ?? "",
    role: member?.role ?? "chief_scribe",
    divisionIds: member?.divisionIds ?? [],
  });
  const roles = MANAGER_ROLES.filter((r) => r === member?.role || canAssignRole(me, { userId: member?.userId, from: member?.role, to: r }));
  const save = useMutation({
    mutationFn: () =>
      member
        ? patch(`/api/team/members/${member.userId}`, { name: form.name, role: form.role, divisionIds: form.divisionIds })
        : post("/api/team/members", form),
    onSuccess: () => {
      toast(member ? "Saved" : `${form.name} added. They can sign in with Google as ${form.email}.`);
      onDone();
    },
  });
  const remove = useMutation({
    mutationFn: () => del(`/api/team/members/${member!.userId}`),
    onSuccess: () => {
      toast(`${member!.name} removed`);
      onDone();
    },
  });
  const toggle = (id: string, on: boolean) =>
    setForm((f) => ({ ...f, divisionIds: on ? [...f.divisionIds, id] : f.divisionIds.filter((x) => x !== id) }));

  return (
    <form
      className="grid gap-stack rounded-control border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">{member ? `Edit ${member.name}` : "Add a manager"}</div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onDone}>
          <X />
        </Button>
      </div>
      <div className="grid gap-stack sm:grid-cols-2">
        <Field label="Name" htmlFor="tm-name">
          <Input id="tm-name" required autoFocus={!member} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Google sign-in email" htmlFor="tm-email">
          <Input id="tm-email" type="email" required disabled={!!member} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
      </div>
      <Field label="Role" htmlFor="tm-role">
        <NativeSelect
          id="tm-role"
          className="w-full sm:w-72"
          disabled={member?.userId === me.userId}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as ManagerRole })}
        >
          {roles.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </NativeSelect>
        <p className="text-muted-foreground text-xs">
          {form.role === "chief_scribe"
            ? "Runs shifts, open shifts, approvals, time off and tasks for their divisions. Sees directories but suggests changes instead of editing."
            : form.role === "senior_chief"
              ? "Sees every division. Manages sites, the scribe roster, Site Training, provider assignments, settings and the team."
              : "Oversees everything, with full access."}
        </p>
      </Field>
      {form.role === "chief_scribe" && (
        <fieldset className="grid gap-inner">
          <legend className="mb-1.5 text-sm font-medium">Divisions they manage</legend>
          {divisions.data?.length === 0 && <p className="text-muted-foreground text-xs">Add divisions above first.</p>}
          <div className="flex flex-wrap gap-x-group gap-y-stack">
            {divisions.data?.map((d) => (
              <label key={d.id} className="flex items-center gap-stack text-sm">
                <Checkbox checked={form.divisionIds.includes(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} />
                {d.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {(save.isError || remove.isError) && <p role="alert" className="text-destructive text-sm">{message(save.error ?? remove.error)}</p>}
      <div className="flex flex-wrap items-center gap-stack">
        <Button type="submit" loading={save.isPending}>{member ? "Save" : "Add manager"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        {member && member.userId !== me.userId && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive ml-auto"
            loading={remove.isPending}
            onClick={async () =>
              (await confirm({
                title: `Remove ${member.name}?`,
                description: "They're signed out and can't sign in again unless you add them back.",
                confirmLabel: "Remove",
                destructive: true,
              })) && remove.mutate()
            }
          >
            Remove access
          </Button>
        )}
      </div>
    </form>
  );
}
