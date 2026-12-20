/**
 * Settings > Team: Divisions and the managers who run them (docs/adr/0011).
 * Senior roles add Divisions, invite Chief Scribes and pick their Divisions. Providers are put
 * in a Division on the Providers page; Sites are shared by every Division.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Mail, Pencil, Plus, UserCog, UserPlus, X } from "lucide-react";
import {
  ROLE_LABELS,
  allowed,
  canAssignRole,
  kindOfRole,
  seesAllDivisions,
  type DivisionView,
  type RoleView,
  type TeamMemberInput,
  type TeamMemberView,
} from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, patch, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import type { DirectoryProvider } from "@scribe-ops/shared";
import { errorMessage, Field } from "@/features/directory/shared";
import { formatDate } from "@/lib/format";
import { NewChiefDialog } from "@/features/onboarding/new-chief-dialog";
import { isTop, useRoles } from "@/features/roles/api";

/** A ready-to-send invite email in the manager's own mail app (there is no invite email from Roster). */
function inviteMailto(m: TeamMemberView) {
  const subject = "Your Roster sign-in";
  const body = `Hi ${m.name.split(" ")[0]},\n\nYou're set up as a manager in Roster. Sign in with your Google account (${m.email}) here:\n${window.location.origin}/login\n\nThanks!`;
  return `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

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
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const create = useMutation({ mutationFn: () => post("/api/team/divisions", { name: name.trim() }), onSuccess: () => (setName(""), toast("Division added.")) });
  const rename = useMutation({ mutationFn: (v: { id: string; name: string }) => patch(`/api/team/divisions/${v.id}`, { name: v.name.trim() }), onSuccess: () => setEditing(null) });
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
        {(create.isError || rename.isError) && <p role="alert" className="text-destructive text-sm">{message(create.error ?? rename.error)}</p>}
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
  // ONB5: New chief setup (docs/adr/0042).
  const [chief, setChief] = useState(false);
  const divisions = useDivisions();
  const divName = new Map((divisions.data ?? []).map((d) => [d.id, d.name]));
  const roleById = new Map((useRoles().data?.roles ?? []).map((r) => [r.id, r]));

  return (
    <Card>
      <CardHeader className="grid-cols-[1fr_auto]">
        <div className="grid gap-inner">
          <CardTitle>Managers</CardTitle>
          <CardDescription>People who sign in to this app. They sign in with Google using the email you add here. Scribes are invited from the Scribes page.</CardDescription>
        </div>
        {editing !== "new" && (
          <div className="flex flex-wrap gap-inner">
            <Button variant="outline" onClick={() => setChief(true)}>
              <UserCog /> Make Chief Scribe
            </Button>
            <Button variant="outline" onClick={() => setEditing("new")}>
              <UserPlus /> Add manager
            </Button>
          </div>
        )}
      </CardHeader>
      <NewChiefDialog open={chief} onOpenChange={setChief} />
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
                    <Badge variant="secondary">{m.roleName ?? ROLE_LABELS[m.role]}</Badge>
                    {m.userId === me.userId && <span className="text-muted-foreground text-xs">You</span>}
                    {!m.hasSignedIn && (
                      <span className="text-muted-foreground text-xs">
                        Hasn't signed in yet{m.invitedAt ? ` · invited ${formatDate(m.invitedAt.slice(0, 10))}` : ""}
                      </span>
                    )}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {m.email}
                    {m.role === "chief_scribe" &&
                      ` · ${m.divisionIds.length ? m.divisionIds.map((id) => divName.get(id) ?? "").filter(Boolean).join(", ") : "No divisions yet"}`}
                    {seesAllDivisions(m.role) && " · All divisions"}
                  </div>
                </div>
                {/* STG8: a nudge for people who haven't signed in, as an email from you with the sign-in link. */}
                {!m.hasSignedIn && (
                  <Button variant="outline" size="sm" asChild>
                    <a href={inviteMailto(m)}>
                      <Mail /> Resend invite
                    </a>
                  </Button>
                )}
                {m.userId === me.userId || !isTop(roleById.get(m.roleId ?? m.role)) || allowed(me, "top_access") ? (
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
  const divisions = useDivisions();
  const allRoles = useRoles().data?.roles ?? [];
  const [form, setForm] = useState<TeamMemberInput>({
    name: member?.name ?? "",
    email: member?.email ?? "",
    role: member?.role ?? "chief_scribe",
    roleId: member?.roleId ?? member?.role ?? "chief_scribe",
    divisionIds: member?.divisionIds ?? [],
  });
  const current = allRoles.find((r) => r.id === (member?.roleId ?? member?.role));
  // Built-in and custom roles (docs/adr/0065); only the ones this manager may give.
  const roles = allRoles.filter(
    (r) =>
      r.id === current?.id ||
      canAssignRole(me, { userId: member?.userId, from: member?.role, to: kindOfRole(r), fromTop: isTop(current), toTop: isTop(r) }),
  );
  const picked: RoleView | undefined = allRoles.find((r) => r.id === form.roleId);
  const reachAll = picked ? picked.reach === "all" : seesAllDivisions(form.role);
  const save = useMutation({
    mutationFn: () =>
      member
        ? patch(`/api/team/members/${member.userId}`, { name: form.name, role: form.role, roleId: form.roleId, divisionIds: form.divisionIds })
        : post("/api/team/members", form),
    onSuccess: () => {
      toast(member ? `${form.name} saved.` : `${form.name} added. They can sign in with Google as ${form.email}.`);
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
          value={form.roleId ?? form.role}
          onChange={(e) => {
            const r = allRoles.find((x) => x.id === e.target.value);
            if (r) setForm({ ...form, role: kindOfRole(r), roleId: r.id });
          }}
        >
          {(roles.length ? roles : allRoles).map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </NativeSelect>
        <p className="text-muted-foreground text-xs">
          {picked?.description ||
            (reachAll ? "Sees every division." : "Works in the divisions they're given.")}{" "}
          Roles and what each can do are in Settings, Roles.
        </p>
      </Field>
      {!reachAll && (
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
      {save.isError && <p role="alert" className="text-destructive text-sm">{message(save.error)}</p>}
      <div className="flex flex-wrap items-center gap-stack">
        <Button type="submit" loading={save.isPending}>{member ? "Save" : "Add manager"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        {member && member.userId !== me.userId && <span className="text-muted-foreground ml-auto text-xs">Remove access under Danger zone, at the bottom of Settings.</span>}
      </div>
    </form>
  );
}
