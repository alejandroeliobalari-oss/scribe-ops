/**
 * Settings > Roles (readiness WS2, docs/adr/0065). Roles are org data: a name, what the role can
 * do (permissions from a fixed list) and how far it reaches (every group, or only the groups the
 * person is assigned in Settings > Structure). The three built-in manager roles start with
 * Roster's starting setup; they can be renamed and their permissions changed (not the Senior Account
 * Manager's), and put back to the default. Scribe, Client and Provider logins stay fixed.
 *
 * Layout from the reference review (Mercury and incident.io role lists, Shopify and Appwrite
 * grouped permission editors) and React Bits Pro members-3's grouped toggles and "also turned on"
 * note, built from kit parts (no new kit component).
 */
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Lock, Plus, RotateCcw, ShieldCheck, Trash2, Users } from "lucide-react";
import {
  PERMISSIONS,
  PERMISSION_INFO,
  roleProblems,
  type Permission,
  type RoleInput,
  type RoleReach,
  type RoleView,
  type RolesPage,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { del, patch, post } from "@/lib/api";
import { errorMessage, Field } from "@/features/directory/shared";
import { cn } from "@/lib/utils";
import { useRoles } from "./api";

const GROUPS = ["Daily work", "Directory and settings", "Team and access"] as const;
const REACH: Record<RoleReach, { title: string; help: string }> = {
  all: { title: "Every group", help: "Sees and acts on the whole company, like a Senior Chief Scribe. Can still be limited to some clients in Structure." },
  assigned: { title: "Only the groups they're assigned", help: "Works only inside the groups you give them in Structure, and everything below, like a Chief Scribe." },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function RolesSettings() {
  const q = useRoles();
  const [editing, setEditing] = React.useState<RoleView | "new" | null>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <QueryError message="Couldn't load roles." onRetry={() => q.refetch()} />;
  const page = q.data;
  return (
    <section className="space-y-4">
      <Card>
        <CardHeader className="grid-cols-[1fr_auto]">
          <div className="grid gap-inner">
            <CardTitle>Manager roles</CardTitle>
            <CardDescription>
              The built-in roles start as Roster has always worked. Change them, or add roles of your own. Scribe, client and provider logins are fixed.
            </CardDescription>
          </div>
          {page.canEdit && (
            <Button variant="outline" onClick={() => setEditing("new")}>
              <Plus /> Add role
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-control border">
            {page.roles.map((r) => (
              <RoleRow key={r.id} role={r} canEdit={page.canEdit} onEdit={() => setEditing(r)} />
            ))}
          </ul>
          {!page.canEdit && <p className="text-muted-foreground mt-3 text-xs">Only managers whose role can manage roles change them.</p>}
        </CardContent>
      </Card>
      {editing && <RoleDialog page={page} role={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function RoleRow({ role: r, canEdit, onEdit }: { role: RoleView; canEdit: boolean; onEdit: () => void }) {
  const names = r.holders.map((h) => h.name);
  return (
    <li className="flex flex-wrap items-center gap-stack px-3 py-row">
      <div className="grid min-w-0 flex-1 basis-64 gap-0.5">
        <div className="flex flex-wrap items-center gap-stack">
          <span className="font-medium">{r.name}</span>
          <Badge variant="secondary">{r.builtin ? "Built-in" : "Custom"}</Badge>
          {r.changed && <Badge variant="outline">Changed</Badge>}
        </div>
        {r.description && <p className="text-muted-foreground text-sm">{r.description}</p>}
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-stack text-xs">
          <span>{r.reach === "all" ? "Every group" : "Assigned groups"}</span>
          <span aria-hidden>·</span>
          <span>{plural(r.permissions.length, "permission", "permissions")} of {PERMISSIONS.length}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1" title={names.join(", ")}>
            <Users className="size-3.5" aria-hidden />
            {names.length ? (names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`) : "Nobody yet"}
          </span>
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onEdit} aria-label={`${canEdit ? "Edit" : "View"} ${r.name}`}>
        {canEdit ? "Edit" : "View"}
      </Button>
    </li>
  );
}

/** Why a permission can't be ticked or unticked here; null when it can. */
function lockReason(p: Permission, f: { permissions: Permission[]; reach: RoleReach }, role: RoleView | null, page: RolesPage): string | null {
  if (!page.canEdit) return "You can view roles but not change them.";
  if (role?.id === "account_manager") return "The Senior Account Manager always has everything.";
  if (!page.mine.includes(p)) return "You can only give permissions you have yourself.";
  if (p === "top_access" && role?.builtin) return "Top access stays with the Senior Account Manager. Use a custom role to share it.";
  if (p === "top_access" && f.reach !== "all" && !f.permissions.includes(p)) return "Top access needs the role to reach every group.";
  if (p === "manage_roles" && role && role.id === page.myRoleId && f.permissions.includes(p)) return "You can't take this off your own role.";
  return null;
}

function RoleDialog({ page, role, onClose }: { page: RolesPage; role: RoleView | null; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const start = page.roles.find((r) => r.id === "chief_scribe");
  const [form, setForm] = React.useState<RoleInput>(() =>
    role
      ? { name: role.name, description: role.description, permissions: role.permissions, reach: role.reach }
      : { name: "", description: "", permissions: start?.permissions ?? ["schedule"], reach: "assigned" },
  );
  const [from, setFrom] = React.useState(start?.id ?? "");
  const [note, setNote] = React.useState("");
  const editable = page.canEdit && role?.id !== "account_manager";
  const held = role?.holders.length ?? 0;
  // Reach and top access decide what people with the role already see; they wait until nobody has it.
  const reachLocked = !page.canEdit || !!role?.builtin || held > 0;
  const problems = roleProblems(form);
  const dirty = !role || form.name !== role.name || form.description !== role.description || form.reach !== role.reach || form.permissions.join() !== role.permissions.join();

  const save = useMutation({
    mutationFn: () => (role ? patch(`/api/roles/${role.id}`, form) : post("/api/roles", form)),
    onSuccess: () => {
      toast(role ? `${form.name} saved. People with it see the change straight away.` : `${form.name} added. Give it to someone in Settings, Team.`);
      onClose();
    },
  });
  const reset = useMutation({ mutationFn: () => post(`/api/roles/${role!.id}/reset`, {}), onSuccess: () => (toast("Back to the default."), onClose()) });
  const remove = useMutation({ mutationFn: () => del(`/api/roles/${role!.id}`), onSuccess: () => (toast(`${role!.name} deleted.`), onClose()) });

  const toggle = (p: Permission, on: boolean) => {
    setForm((f) => {
      let next = on ? [...f.permissions, p] : f.permissions.filter((x) => x !== p);
      let msg = "";
      // Every manager permission needs the admin app (members-3's "also turned on" note).
      if (on && p !== "schedule" && !next.includes("schedule")) {
        next = [...next, "schedule"];
        msg = "Use the admin app also turned on, since every other permission needs it.";
      }
      if (!on && p === "schedule" && next.length) {
        const locked = next.filter((x) => lockReason(x, f, role, page));
        if (locked.length) return f;
        msg = `${plural(next.length, "other permission", "other permissions")} also turned off, since they need the admin app.`;
        next = [];
      }
      setNote(msg);
      return { ...f, permissions: PERMISSIONS.filter((x) => next.includes(x)) };
    });
  };

  const err = save.error ?? reset.error ?? remove.error;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="role-title" dirty={editable && dirty && !!role} fullScreenOnPhone className="sm:max-w-2xl">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problems.length) save.mutate();
        }}
      >
        <DialogHeader>
          <DialogTitle id="role-title">{role ? (editable ? `Edit ${role.name}` : role.name) : "Add a role"}</DialogTitle>
          <DialogDescription>
            {role?.builtin
              ? "A built-in role. You can rename it and change what it can do; its reach stays the same."
              : "A role of your own: name it after the job, pick how far it reaches and what it can do."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-group">
          <div className="grid gap-stack sm:grid-cols-2">
            <Field label="Name" htmlFor="role-name">
              <Input id="role-name" required maxLength={60} disabled={!page.canEdit} autoFocus={!role} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Regional Lead" />
            </Field>
            {!role && (
              <Field label="Start from" htmlFor="role-from">
                <NativeSelect
                  id="role-from"
                  className="w-full"
                  value={from}
                  onChange={(e) => {
                    const r = page.roles.find((x) => x.id === e.target.value);
                    setFrom(e.target.value);
                    if (r) setForm((f) => ({ ...f, permissions: r.permissions.filter((p) => page.mine.includes(p) && p !== "top_access"), reach: r.reach }));
                  }}
                >
                  {page.roles.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </NativeSelect>
              </Field>
            )}
          </div>
          <Field label="What it's for" htmlFor="role-desc">
            <Textarea id="role-desc" rows={2} maxLength={200} disabled={!page.canEdit} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Runs scheduling for a region's divisions." />
          </Field>

          <fieldset className="grid gap-stack" disabled={reachLocked}>
            <legend className="mb-1.5 text-sm font-medium">How far it reaches</legend>
            <div className="grid gap-stack sm:grid-cols-2">
              {(Object.keys(REACH) as RoleReach[]).map((k) => (
                <label
                  key={k}
                  className={cn(
                    "flex items-start gap-stack rounded-md border p-3 text-sm",
                    form.reach === k ? "border-brand bg-brand/6" : "hover:bg-muted/50",
                    reachLocked ? "cursor-not-allowed opacity-80" : "cursor-pointer",
                  )}
                >
                  <input
                    type="radio"
                    name="reach"
                    value={k}
                    checked={form.reach === k}
                    onChange={() => setForm((f) => ({ ...f, reach: k, permissions: k === "all" ? f.permissions : f.permissions.filter((p) => p !== "top_access") }))}
                    className="accent-brand mt-0.5 size-4"
                  />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{REACH[k].title}</span>
                    <span className="text-muted-foreground text-xs">{REACH[k].help}</span>
                  </span>
                </label>
              ))}
            </div>
            {page.canEdit && role && (role.builtin || held > 0) && (
              <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Lock className="size-3.5" aria-hidden />
                {role.builtin ? "A built-in role's reach can't change. Make a new role instead." : `${plural(held, "person has", "people have")} this role. Move them to another role to change its reach.`}
              </p>
            )}
          </fieldset>

          <div className="grid gap-group">
            {GROUPS.map((g) => (
              <fieldset key={g} className="grid gap-stack">
                <legend className="mb-1 text-sm font-medium">{g}</legend>
                <ul className="divide-y rounded-control border">
                  {PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === g).map((p) => {
                    const on = form.permissions.includes(p);
                    const lock = lockReason(p, form, role, page);
                    const id = `perm-${p}`;
                    return (
                      <li key={p} className="flex items-start gap-stack px-3 py-2.5">
                        <Checkbox id={id} className="mt-0.5" checked={on} disabled={!!lock} onChange={(e) => toggle(p, e.target.checked)} aria-describedby={`${id}-help`} />
                        <label htmlFor={id} className={cn("grid min-w-0 flex-1 gap-0.5 text-sm", lock ? "cursor-default" : "cursor-pointer")}>
                          <span className="flex items-center gap-1 font-medium">
                            {PERMISSION_INFO[p].label}
                            {p === "top_access" && <ShieldCheck className="text-muted-foreground size-3.5" aria-hidden />}
                          </span>
                          <span id={`${id}-help`} className="text-muted-foreground text-xs">
                            {PERMISSION_INFO[p].help}
                            {lock && page.canEdit && role?.id !== "account_manager" ? ` ${lock}` : ""}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ))}
          </div>
          {note && (
            <p role="status" className="text-muted-foreground text-xs">
              {note}
            </p>
          )}
          {problems.length > 0 && page.canEdit && (
            <p role="alert" className="text-destructive text-sm">
              {problems[0]}
            </p>
          )}
          {err && (
            <p role="alert" className="text-destructive text-sm">
              {errorMessage(err)}
            </p>
          )}
        </DialogBody>
        <DialogFooter className="flex-wrap">
          {page.canEdit && role && !role.builtin && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive mr-auto"
              disabled={held > 0}
              title={held ? "Give the people with this role another role first." : undefined}
              loading={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: `Delete ${role.name}?`, description: "Nobody has it, so nothing else changes.", confirmLabel: "Delete role", destructive: true })) remove.mutate();
              }}
            >
              <Trash2 /> Delete role
            </Button>
          )}
          {page.canEdit && role?.builtin && role.changed && (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto"
              loading={reset.isPending}
              onClick={async () => {
                if (await confirm({ title: `Put ${role.name} back to the default?`, description: "Its name and permissions go back to how Roster started. Everyone with it gets the default straight away.", confirmLabel: "Put back" }))
                  reset.mutate();
              }}
            >
              <RotateCcw /> Back to default
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            {editable ? "Cancel" : "Close"}
          </Button>
          {editable && (
            <Button type="submit" disabled={!dirty || problems.length > 0 || !form.name.trim()} loading={save.isPending}>
              {role ? "Save role" : "Add role"}
            </Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}
