/**
 * Settings > Structure (docs/adr/0055). Each company builds its own shape: its Levels (Client >
 * Region > Division...), the groups at each, which Level walls workers apart, where Sites belong
 * and who is assigned where. Changes apply at once (no Save bar), so the cards are marked
 * data-no-dirty. The tree uses the kit Tree (React Bits Pro list-12 styles).
 */
import * as React from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { ROLE_LABELS, type Role, type StructureLevel, type StructureNodeView, type StructurePage } from "@scribe-ops/shared";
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
import { Tree, type TreeItem } from "@/components/ui/tree";
import { errorMessage, Field } from "@/features/directory/shared";
import { useStructure, useStructureChange } from "./api";

type Change = ReturnType<typeof useStructureChange>;

/** Runs a change and says what went wrong in a toast. */
function useRun() {
  const toast = useToast();
  return async (f: () => Promise<unknown>, done?: string) => {
    try {
      await f();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(errorMessage(e));
      return false;
    }
  };
}

const levelById = (p: StructurePage) => new Map(p.levels.map((l) => [l.id, l]));

/** Groups a Node may sit inside: any group at a higher Level. */
function parentsFor(p: StructurePage, levelId: string, self?: string): StructureNodeView[] {
  const levels = levelById(p);
  const pos = levels.get(levelId)?.position ?? 0;
  const below = new Set<string>();
  if (self) {
    const stack = [self];
    while (stack.length) {
      const id = stack.pop()!;
      below.add(id);
      for (const n of p.nodes) if (n.parentId === id) stack.push(n.id);
    }
  }
  return p.nodes.filter((n) => (levels.get(n.levelId)?.position ?? 99) < pos && !below.has(n.id));
}

/** A group's name with the groups above it, e.g. "University of Miami › East". */
function pathOf(p: StructurePage, id: string): string {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  let n = byId.get(id);
  for (let i = 0; n && i < 12; i++) {
    out.unshift(n.name);
    n = n.parentId ? byId.get(n.parentId) : undefined;
  }
  return out.join(" › ");
}

export function StructureSettings() {
  const q = useStructure();
  const change = useStructureChange();
  if (q.isError) return <QueryError message="Couldn't load your structure." onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-64 w-full" />;
  const p = q.data;
  return (
    <div className="grid gap-group" data-no-dirty>
      <LevelsCard p={p} change={change} />
      <WallCard p={p} change={change} />
      <GroupsCard p={p} change={change} />
      <SitesCard p={p} change={change} />
      <AssignedCard p={p} change={change} />
    </div>
  );
}

// ---------------------------------------------------------------------------

function LevelsCard({ p, change }: { p: StructurePage; change: Change }) {
  const run = useRun();
  const confirm = useConfirm();
  const [name, setName] = React.useState("");
  const [above, setAbove] = React.useState("");
  const ids = p.levels.map((l) => l.id);
  const move = (i: number, by: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    return run(() => change.orderLevels.mutateAsync(next), "Levels reordered.");
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Levels</CardTitle>
        <CardDescription>
          How your company is organized, top first. Providers and Chief Scribes belong to the lowest level. Add your own levels, like regions or health systems, anywhere above it.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-group">
        <ol className="grid gap-stack">
          {p.levels.map((l, i) => (
            <LevelRow
              key={l.id}
              level={l}
              count={p.nodes.filter((n) => n.levelId === l.id).length}
              canEdit={p.canEdit}
              first={i === 0}
              last={i === p.levels.length - 1 || (i === p.levels.length - 2 && p.levels[p.levels.length - 1]!.anchor === "division")}
              onUp={() => move(i, -1)}
              onDown={() => move(i, 1)}
              onRename={(v) => run(() => change.patchLevel.mutateAsync({ id: l.id, name: v.name, plural: v.plural }), `Renamed to ${v.name}.`)}
              onRemove={async () => {
                const ok = await confirm({
                  title: `Remove ${l.plural}?`,
                  description: `Its groups go, and whatever was inside them moves up a level. Sites and people stay.`,
                  confirmLabel: `Remove ${l.plural}`,
                  destructive: true,
                });
                if (ok) await run(() => change.deleteLevel.mutateAsync(l.id), `${l.plural} removed.`);
              }}
            />
          ))}
        </ol>
        {p.canEdit && (
          <form
            className="flex flex-wrap items-end gap-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!name.trim()) return;
              if (await run(() => change.addLevel.mutateAsync({ name: name.trim(), ...(above ? { aboveLevelId: above } : {}) }), `${name.trim()} added.`)) setName("");
            }}
          >
            <Field label="New level name" htmlFor="new-level">
              <Input id="new-level" value={name} onChange={(e) => setName(e.target.value)} placeholder="Region" className="w-48" maxLength={80} />
            </Field>
            <Field label="Put it above" htmlFor="new-level-above">
              <NativeSelect id="new-level-above" value={above} onChange={(e) => setAbove(e.target.value)} className="w-48">
                <option value="">{p.levels[p.levels.length - 1]?.plural ?? "Divisions"}</option>
                {p.levels.slice(0, -1).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.plural}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Button type="submit" variant="outline" disabled={!name.trim()}>
              <Plus aria-hidden /> Add level
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function LevelRow({
  level,
  count,
  canEdit,
  first,
  last,
  onUp,
  onDown,
  onRename,
  onRemove,
}: {
  level: StructureLevel;
  count: number;
  canEdit: boolean;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onRename: (v: { name: string; plural: string }) => Promise<unknown>;
  onRemove: () => void;
}) {
  const [name, setName] = React.useState(level.name);
  const [plural, setPlural] = React.useState(level.plural);
  React.useEffect(() => {
    setName(level.name);
    setPlural(level.plural);
  }, [level.name, level.plural]);
  const dirty = name.trim() !== level.name || plural.trim() !== level.plural;
  const isBottom = level.anchor === "division";
  return (
    <li className="flex flex-wrap items-end gap-stack rounded-md border p-3">
      <Field label="One" htmlFor={`lvl-${level.id}-name`}>
        <Input id={`lvl-${level.id}-name`} value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} className="w-40" maxLength={80} />
      </Field>
      <Field label="Several" htmlFor={`lvl-${level.id}-plural`}>
        <Input id={`lvl-${level.id}-plural`} value={plural} disabled={!canEdit} onChange={(e) => setPlural(e.target.value)} className="w-40" maxLength={80} />
      </Field>
      <div className="flex flex-1 flex-wrap items-center gap-inner self-center">
        {level.anchor === "client" && <Badge variant="secondary">Client logins and reports</Badge>}
        {isBottom && <Badge variant="secondary">Providers and chiefs</Badge>}
        {level.walls && <Badge variant="brand">Wall</Badge>}
        <span className="text-muted-foreground text-sm">
          {count} {count === 1 ? "group" : "groups"}
        </span>
      </div>
      {canEdit && (
        <div className="ms-auto flex gap-inner">
          {dirty && (
            <Button size="sm" variant="outline" onClick={() => name.trim() && plural.trim() && onRename({ name: name.trim(), plural: plural.trim() })}>
              Rename
            </Button>
          )}
          {!isBottom && (
            <>
              <Button size="icon" variant="ghost" aria-label={`Move ${level.plural} up`} disabled={first} onClick={onUp}>
                <ArrowUp aria-hidden />
              </Button>
              <Button size="icon" variant="ghost" aria-label={`Move ${level.plural} down`} disabled={last} onClick={onDown}>
                <ArrowDown aria-hidden />
              </Button>
            </>
          )}
          {!level.anchor && (
            <Button size="icon" variant="ghost" aria-label={`Remove ${level.plural}`} onClick={onRemove}>
              <Trash2 aria-hidden />
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------

function WallCard({ p, change }: { p: StructurePage; change: Change }) {
  const run = useRun();
  const confirm = useConfirm();
  const current = p.levels.find((l) => l.walls)?.id ?? "";
  const [value, setValue] = React.useState(current);
  React.useEffect(() => setValue(current), [current]);
  const chosen = p.levels.find((l) => l.id === value);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Wall between workers</CardTitle>
        <CardDescription>
          Workers in different groups at this level never see each other's open shifts, names or chats, and each group gets its own home chat. Managers see the groups they're assigned to.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-stack">
        <Field label="Wall workers apart by" htmlFor="wall-level">
          <NativeSelect id="wall-level" value={value} disabled={!p.canMoveWall} onChange={(e) => setValue(e.target.value)} className="w-56">
            {p.levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            <option value="">No wall: everyone sees everyone</option>
          </NativeSelect>
        </Field>
        {p.canMoveWall ? (
          <Button
            variant="outline"
            disabled={value === current}
            onClick={async () => {
              const ok = await confirm({
                title: chosen ? `Wall workers apart by ${chosen.name.toLowerCase()}?` : "Take the wall away?",
                description: chosen
                  ? `Workers will only see shifts, people and chats in their own ${chosen.name.toLowerCase()}. Home chats change to one per ${chosen.name.toLowerCase()}.`
                  : "Every worker will see every open shift, every other worker and the Main chat.",
                confirmLabel: chosen ? "Move the wall" : "Take it away",
              });
              if (ok) await run(() => change.setWall.mutateAsync(value || null), chosen ? `Workers are walled apart by ${chosen.name.toLowerCase()}.` : "The wall is gone.");
            }}
          >
            Move the wall
          </Button>
        ) : (
          <p className="text-muted-foreground text-sm self-center">Only senior managers who see every client move the wall.</p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function GroupsCard({ p, change }: { p: StructurePage; change: Change }) {
  const run = useRun();
  const [selected, setSelected] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const levels = levelById(p);
  const siteName = new Map(p.sites.map((s) => [s.id, s.name]));
  const items = React.useMemo(() => {
    const toItem = (n: StructureNodeView): TreeItem => {
      const kids = p.nodes.filter((c) => c.parentId === n.id);
      const level = levels.get(n.levelId);
      const parts = [
        n.siteIds.length ? `${n.siteIds.length} ${n.siteIds.length === 1 ? "site" : "sites"}` : null,
        level?.anchor === "division" ? `${n.providerCount} ${n.providerCount === 1 ? "provider" : "providers"}` : null,
      ].filter(Boolean);
      return {
        id: n.id,
        label: n.name,
        text: n.name,
        badge: <Badge variant="outline">{level?.name ?? "Group"}</Badge>,
        meta: parts.join(" · ") || undefined,
        children: kids.map(toItem),
      };
    };
    const ids = new Set(p.nodes.map((n) => n.id));
    return p.nodes.filter((n) => !n.parentId || !ids.has(n.parentId)).sort((a, b) => (levels.get(a.levelId)?.position ?? 0) - (levels.get(b.levelId)?.position ?? 0) || a.name.localeCompare(b.name)).map(toItem);
  }, [p, levels]);
  const node = p.nodes.find((n) => n.id === selected);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Groups</CardTitle>
        <CardDescription>Every client, division and group of your own, inside the one above it. A group with nothing above it isn't placed yet. Pick one to rename, move or delete it.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-group">
        {items.length ? <Tree items={items} label="Your structure" selectedId={selected} onSelect={setSelected} /> : <p className="text-sm">No groups yet.</p>}
        {p.canEdit && (
          <div>
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add group
            </Button>
          </div>
        )}
        {node && (
          <p className="text-muted-foreground text-sm">
            {node.siteIds.length ? `Sites here: ${node.siteIds.map((id) => siteName.get(id)).join(", ")}.` : "No sites belong to this group itself."}
          </p>
        )}
      </CardContent>
      <AddGroupDialog p={p} open={adding} onOpenChange={setAdding} onAdd={(v) => run(() => change.addNode.mutateAsync(v), `${v.name} added.`)} />
      {node && p.canEdit && (
        <EditGroupDialog
          key={node.id}
          p={p}
          node={node}
          onClose={() => setSelected(null)}
          onSave={(v) => run(() => change.patchNode.mutateAsync({ id: node.id, ...v }), "Saved.")}
          onDelete={() => run(() => change.deleteNode.mutateAsync(node.id), `${node.name} deleted.`).then((ok) => ok && setSelected(null))}
        />
      )}
    </Card>
  );
}

function AddGroupDialog({ p, open, onOpenChange, onAdd }: { p: StructurePage; open: boolean; onOpenChange: (o: boolean) => void; onAdd: (v: { levelId: string; parentId: string | null; name: string }) => Promise<boolean> }) {
  const [levelId, setLevelId] = React.useState(p.levels[0]?.id ?? "");
  const [parentId, setParentId] = React.useState("");
  const [name, setName] = React.useState("");
  const parents = parentsFor(p, levelId);
  const level = p.levels.find((l) => l.id === levelId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="add-group-title" className="sm:max-w-md">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || !levelId) return;
          if (await onAdd({ levelId, parentId: parentId || null, name: name.trim() })) {
            setName("");
            onOpenChange(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle id="add-group-title">Add group</DialogTitle>
          <DialogDescription>{level?.anchor === "client" ? "A new client, with its own client page." : level?.anchor === "division" ? "A new division for providers and chiefs." : "A group of your own."}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-group">
          <Field label="Level" htmlFor="group-level">
            <NativeSelect
              id="group-level"
              value={levelId}
              onChange={(e) => {
                setLevelId(e.target.value);
                setParentId("");
              }}
            >
              {p.levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Inside" htmlFor="group-parent">
            <NativeSelect id="group-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} disabled={!parents.length}>
              <option value="">Nothing yet</option>
              {parents.map((n) => (
                <option key={n.id} value={n.id}>
                  {pathOf(p, n.id)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Name" htmlFor="group-name">
            <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim()}>
            Add
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

function EditGroupDialog({
  p,
  node,
  onClose,
  onSave,
  onDelete,
}: {
  p: StructurePage;
  node: StructureNodeView;
  onClose: () => void;
  onSave: (v: { name?: string; parentId?: string | null }) => Promise<boolean>;
  onDelete: () => void;
}) {
  const confirm = useConfirm();
  const [name, setName] = React.useState(node.name);
  const [parentId, setParentId] = React.useState(node.parentId ?? "");
  const level = p.levels.find((l) => l.id === node.levelId);
  const parents = parentsFor(p, node.levelId, node.id);
  const kids = p.nodes.filter((n) => n.parentId === node.id).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="edit-group-title" className="sm:max-w-md">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const v = { ...(name.trim() !== node.name ? { name: name.trim() } : {}), ...((parentId || null) !== node.parentId ? { parentId: parentId || null } : {}) };
          if (!Object.keys(v).length || (await onSave(v))) onClose();
        }}
      >
        <DialogHeader>
          <DialogTitle id="edit-group-title">{node.name}</DialogTitle>
          <DialogDescription>{level?.name ?? "Group"}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-group">
          <Field label="Name" htmlFor="edit-group-name">
            <Input id="edit-group-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </Field>
          <Field label="Inside" htmlFor="edit-group-parent">
            <NativeSelect id="edit-group-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} disabled={!parents.length}>
              <option value="">Nothing (not placed)</option>
              {parents.map((n) => (
                <option key={n.id} value={n.id}>
                  {pathOf(p, n.id)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="me-auto text-destructive"
            onClick={async () => {
              const ok = await confirm({
                title: `Delete ${node.name}?`,
                description: [
                  kids ? `The ${kids} ${kids === 1 ? "group" : "groups"} inside move up a level.` : null,
                  level?.anchor === "client" ? "Its client page, logins and reports go too." : null,
                  level?.anchor === "division" ? "Its providers are left with no division and its chiefs lose it." : null,
                ]
                  .filter(Boolean)
                  .join(" ") || "Its sites move up a level.",
                confirmLabel: `Delete ${node.name}`,
                destructive: true,
              });
              if (ok) onDelete();
            }}
          >
            <Trash2 aria-hidden /> Delete
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------

function NodeOptions({ p }: { p: StructurePage }) {
  const levels = levelById(p);
  return (
    <>
      {[...p.nodes]
        .sort((a, b) => pathOf(p, a.id).localeCompare(pathOf(p, b.id)))
        .map((n) => (
          <option key={n.id} value={n.id}>
            {pathOf(p, n.id)} ({levels.get(n.levelId)?.name.toLowerCase()})
          </option>
        ))}
    </>
  );
}

function SitesCard({ p, change }: { p: StructurePage; change: Change }) {
  const run = useRun();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sites in the structure</CardTitle>
        <CardDescription>The group each site belongs to. A site in no group, or above the wall, is open to every worker.</CardDescription>
      </CardHeader>
      <CardContent>
        {p.sites.length ? (
          <ul className="grid gap-stack">
            {p.sites.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-stack">
                <label htmlFor={`site-node-${s.id}`} className="text-sm font-medium">
                  {s.name}
                </label>
                <NativeSelect
                  id={`site-node-${s.id}`}
                  value={s.nodeId ?? ""}
                  disabled={!p.canEdit}
                  className="w-72 max-w-full"
                  onChange={(e) => run(() => change.setSite.mutateAsync({ siteId: s.id, nodeId: e.target.value || null }), `${s.name} moved.`)}
                >
                  <option value="">No group: open to everyone</option>
                  <NodeOptions p={p} />
                </NativeSelect>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">No sites yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

function AssignedCard({ p, change }: { p: StructurePage; change: Change }) {
  const run = useRun();
  const [editing, setEditing] = React.useState<string | null>(null);
  const people = p.managers.filter((m) => m.role !== "account_manager");
  const who = people.find((m) => m.userId === editing);
  const name = new Map(p.nodes.map((n) => [n.id, pathOf(p, n.id)]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Who's assigned where</CardTitle>
        <CardDescription>A Chief Scribe runs every division inside the groups they're given. A Senior Chief Scribe with no groups sees everything. Senior Account Managers always see everything.</CardDescription>
      </CardHeader>
      <CardContent>
        {people.length ? (
          <ul className="grid gap-stack">
            {people.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-stack">
                <div className="grid gap-0.5">
                  <span className="text-sm font-medium">{m.name}</span>
                  <span className="text-muted-foreground text-sm">
                    {ROLE_LABELS[m.role as Role]}: {m.nodeIds.length ? m.nodeIds.map((id) => name.get(id)).join("; ") : m.role === "senior_chief" ? "everything" : "nothing yet"}
                  </span>
                </div>
                {p.canEdit && (m.role !== "senior_chief" || p.isAccountManager) && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(m.userId)}>
                    Change
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">No Chief Scribes or Senior Chief Scribes yet.</p>
        )}
      </CardContent>
      {who && (
        <AssignDialog
          key={who.userId}
          p={p}
          person={who}
          onClose={() => setEditing(null)}
          onSave={(nodeIds) => run(() => change.setManager.mutateAsync({ userId: who.userId, nodeIds }), `${who.name} saved.`)}
        />
      )}
    </Card>
  );
}

function AssignDialog({ p, person, onClose, onSave }: { p: StructurePage; person: StructurePage["managers"][number]; onClose: () => void; onSave: (ids: string[]) => Promise<boolean> }) {
  const [ids, setIds] = React.useState(new Set(person.nodeIds));
  const levels = levelById(p);
  const nodes = [...p.nodes].sort((a, b) => pathOf(p, a.id).localeCompare(pathOf(p, b.id)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="assign-title" fullScreenOnPhone className="sm:max-w-lg">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onSave([...ids])) onClose();
        }}
      >
        <DialogHeader>
          <DialogTitle id="assign-title">Where {person.name} is assigned</DialogTitle>
          <DialogDescription>They reach everything inside each group you tick.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className="grid gap-stack">
            <legend className="sr-only">Groups</legend>
            {nodes.map((n) => (
              <label key={n.id} className="flex items-center gap-inner text-sm">
                <Checkbox
                  checked={ids.has(n.id)}
                  onChange={(e) =>
                    setIds((s) => {
                      const next = new Set(s);
                      if (e.target.checked) next.add(n.id);
                      else next.delete(n.id);
                      return next;
                    })
                  }
                />
                <span>
                  {pathOf(p, n.id)} <span className="text-muted-foreground">({levels.get(n.levelId)?.name.toLowerCase()})</span>
                </span>
              </label>
            ))}
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
