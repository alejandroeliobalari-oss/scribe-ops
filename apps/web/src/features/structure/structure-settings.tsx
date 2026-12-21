/**
 * Settings > Structure (docs/adr/0056). Each company builds its own shape: its Levels (Client >
 * Region > Division...), the groups at each, which Level walls workers apart, where Sites belong
 * and who is assigned where.
 *
 * Layout follows the org tools people already know (Workday's ordered levels, org chart apps with a
 * details panel): a summary of the shape and the wall at the top, then the tree on the left and
 * the picked group on the right, where its sites, people and the groups inside it are edited in
 * place. On a phone the group opens full screen. Rare jobs (editing levels, moving the wall) open
 * in dialogs that say what will change before anything does. Changes apply at once (no Save bar),
 * so the page is marked data-no-dirty. The tree uses the kit Tree (React Bits Pro list-12 styles).
 *
 * "Who you schedule staff for" (docs/adr/0070) sits in the shape card: clients, your own locations
 * or both. It's the same question setup asks, answered with the kit OptionTiles (React Bits Pro
 * onboarding-4, as Descript's and Clay's "what will you use it for" pickers), and the dialog says what
 * changes before anything does.
 */
import * as React from "react";
import { ArrowDown, ArrowUp, Building, ChevronRight, FolderTree, Layers, Lock, MapPin, Plus, Search, Trash2, Unlock, UserRound, X } from "lucide-react";
import { CLIENT_MODE_INFO, CLIENT_MODES, OUR_OWN_NAME, ROLE_LABELS, type ClientMode, type Role, type StructureLevel, type StructureNodeView, type StructurePage } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { OptionTiles } from "@/components/ui/option-tiles";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Tree, type TreeItem } from "@/components/ui/tree";
import { errorMessage, Field } from "@/features/directory/shared";
import { useIsWide } from "@/features/directory/people-ui";
import { cn } from "@/lib/utils";
import { useClientLevelImpact, useStructure, useStructureChange } from "./api";

type Change = ReturnType<typeof useStructureChange>;
type Manager = StructurePage["managers"][number];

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

const lower = (s: string) => s.toLowerCase();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const levelById = (p: StructurePage) => new Map(p.levels.map((l) => [l.id, l]));
const nodeById = (p: StructurePage) => new Map(p.nodes.map((n) => [n.id, n]));

/** The group and every group above it, nearest first. */
function chainOf(p: StructurePage, id: string): StructureNodeView[] {
  const byId = nodeById(p);
  const out: StructureNodeView[] = [];
  let n = byId.get(id);
  for (let i = 0; n && i < 12; i++) {
    out.push(n);
    n = n.parentId ? byId.get(n.parentId) : undefined;
  }
  return out;
}

/** A group's name with the groups above it, e.g. "University of Miami › East". */
const pathOf = (p: StructurePage, id: string) =>
  chainOf(p, id)
    .map((n) => n.name)
    .reverse()
    .join(" › ");

/** The group and everything inside it. */
function subtreeIds(p: StructurePage, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    out.add(cur);
    for (const n of p.nodes) if (n.parentId === cur) stack.push(n.id);
  }
  return out;
}

/** Groups a Node may sit inside: any group at a higher Level that isn't inside it. */
function parentsFor(p: StructurePage, levelId: string, self?: string): StructureNodeView[] {
  const levels = levelById(p);
  const pos = levels.get(levelId)?.position ?? 0;
  const below = self ? subtreeIds(p, self) : new Set<string>();
  return p.nodes.filter((n) => (levels.get(n.levelId)?.position ?? 99) < pos && !below.has(n.id));
}

/** The Level right under this one, where "Add inside" puts a new group. */
function levelBelow(p: StructurePage, levelId: string): StructureLevel | undefined {
  const sorted = [...p.levels].sort((a, b) => a.position - b.position);
  return sorted[sorted.findIndex((l) => l.id === levelId) + 1];
}

/** A group with nothing above it, while there are higher groups it could sit in. */
function unplaced(p: StructurePage, n: StructureNodeView): boolean {
  if (n.parentId) return false;
  const levels = levelById(p);
  const pos = levels.get(n.levelId)?.position ?? 0;
  return p.nodes.some((x) => (levels.get(x.levelId)?.position ?? 99) < pos);
}

const wallOf = (p: StructurePage) => p.levels.find((l) => l.walls) ?? null;

/** Who may be assigned from this page: Chief Scribes, and Senior Chief Scribes by the SAM. */
const assignable = (p: StructurePage, m: Manager) => (p.canAssign ?? p.canEdit) && (m.role !== "senior_chief" || p.isAccountManager);

export function StructureSettings() {
  const q = useStructure();
  const change = useStructureChange();
  const [selected, setSelected] = React.useState<string | null>(null);
  if (q.isError) return <QueryError message="Couldn't load your structure." onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-64 w-full" />;
  const p = q.data;
  return (
    <div className="grid gap-group" data-no-dirty>
      <ShapeCard p={p} change={change} />
      <NeedsAHome p={p} change={change} onPick={setSelected} />
      <GroupsCard p={p} change={change} selected={p.nodes.some((n) => n.id === selected) ? selected : null} onSelect={setSelected} />
      <PeopleCard p={p} change={change} onPick={setSelected} />
    </div>
  );
}

// --- The shape: levels and the wall ----------------------------------------

function ShapeCard({ p, change }: { p: StructurePage; change: Change }) {
  const [editLevels, setEditLevels] = React.useState(false);
  const [moveWall, setMoveWall] = React.useState(false);
  const wall = wallOf(p);
  const levels = [...p.levels].sort((a, b) => a.position - b.position);
  const count = (l: StructureLevel) => p.nodes.filter((n) => n.levelId === l.id).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your structure</CardTitle>
        <CardDescription>How your company is organized, top first, and where workers are walled apart.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-group">
        <ol aria-label="Levels" className="flex flex-wrap items-center gap-inner">
          {levels.map((l, i) => (
            <li key={l.id} className="flex items-center gap-inner">
              {i > 0 && <ChevronRight className="text-muted-foreground size-4" aria-hidden />}
              <span className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm", l.walls && "border-brand/40 bg-brand/8")}>
                {l.walls && <Lock className="text-brand size-3.5" aria-label="Wall" />}
                <span className="font-medium">{l.plural}</span>
                <span className="text-muted-foreground tabular-nums">{count(l)}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <p className="flex max-w-reading items-start gap-inner text-sm">
            {wall ? <Lock className="text-brand mt-0.5 size-4 shrink-0" aria-hidden /> : <Unlock className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />}
            <span>
              {wall ? (
                <>
                  <strong>Walled by {lower(wall.name)}.</strong> Workers only see open shifts, other workers and chats in their own {lower(wall.name)}, and each{" "}
                  {lower(wall.name)} has its own home chat.
                </>
              ) : (
                <>
                  <strong>No wall.</strong> Every worker sees every open shift, every other worker and the Main chat.
                </>
              )}
            </span>
          </p>
          <div className="flex flex-wrap gap-inner">
            {p.canEdit && (
              <Button variant="outline" onClick={() => setEditLevels(true)}>
                <Layers aria-hidden /> Edit levels
              </Button>
            )}
            {p.canMoveWall && (
              <Button variant="outline" onClick={() => setMoveWall(true)}>
                <Lock aria-hidden /> Change the wall
              </Button>
            )}
          </div>
        </div>
        {!p.canMoveWall && p.canEdit && <p className="text-muted-foreground text-sm">Only senior managers who see every client move the wall.</p>}
        <ClientsRow p={p} change={change} />
      </CardContent>
      <LevelsDialog p={p} change={change} open={editLevels} onOpenChange={setEditLevels} />
      {moveWall && <WallDialog p={p} change={change} onClose={() => setMoveWall(false)} />}
    </Card>
  );
}

// --- Who you schedule staff for (docs/adr/0070) ------------------------------

const clientLevelOf = (p: StructurePage) => p.levels.find((l) => l.anchor === "client") ?? null;
const modeOf = (p: StructurePage): ClientMode => p.mode ?? (clientLevelOf(p) ? "clients" : "own");

function ClientsRow({ p, change }: { p: StructurePage; change: Change }) {
  const [open, setOpen] = React.useState(false);
  const mode = modeOf(p);
  return (
    <div className="flex flex-wrap items-start justify-between gap-stack border-t pt-group">
      <p className="flex max-w-reading items-start gap-inner text-sm">
        <Building className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong>You schedule staff for: {lower(CLIENT_MODE_INFO[mode].label)}.</strong> {CLIENT_MODE_INFO[mode].description}
        </span>
      </p>
      {p.canEdit && (
        <Button variant="outline" aria-label="Change who you schedule staff for" onClick={() => setOpen(true)}>
          Change
        </Button>
      )}
      {open && <ClientsDialog p={p} change={change} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Switching between clients, your own locations and both says what moves before anything does. */
function ClientsDialog({ p, change, onClose }: { p: StructurePage; change: Change; onClose: () => void }) {
  const run = useRun();
  const now = modeOf(p);
  const [mode, setMode] = React.useState<ClientMode>(now);
  const clientLevel = clientLevelOf(p);
  const stopping = mode === "own" && now !== "own";
  const impact = useClientLevelImpact(stopping);
  const top = p.nodes.filter((n) => !n.parentId).length;
  const ourOwn = p.nodes.find((n) => n.ourOwn);
  const wall = wallOf(p);

  let body: React.ReactNode = <p className="text-muted-foreground text-sm">This is how you're set up now.</p>;
  let action: { label: string; destructive?: boolean; disabled?: boolean; go: () => Promise<boolean> } | null = null;
  if (now === "own" && mode !== "own") {
    body = (
      <ul className="grid list-disc gap-1 ps-5 text-sm">
        <li>A Client level goes on top of your structure, so each client gets its own page, logins and reports.</li>
        {top > 0 && <li>Your {plural(top, "group goes", "groups go")} under one client called {OUR_OWN_NAME}, so nobody is walled apart.</li>}
        <li>Nothing is walled until you change the wall. Add your clients first.</li>
      </ul>
    );
    action = { label: "Start using clients", go: () => run(() => change.startClients.mutateAsync(), "You can add clients now.") };
  } else if (stopping) {
    const i = impact.data;
    if (!p.canMoveWall) body = <p className="text-muted-foreground text-sm">Only senior managers who see every client can stop using clients.</p>;
    else if (impact.isError) body = <QueryError message="Couldn't check what would change." onRetry={() => impact.refetch()} />;
    else if (!i) body = <Skeleton className="h-16 w-full" />;
    else if (i.problem)
      body = (
        <Alert variant="destructive">
          <AlertTitle>Not yet</AlertTitle>
          <AlertDescription>{i.problem}</AlertDescription>
        </Alert>
      );
    else
      body = (
        <div className="grid gap-stack text-sm">
          <ul className="grid list-disc gap-1 ps-5">
            <li>The {lower(clientLevel?.name ?? "client")} level goes{i.clients.length ? `, with ${i.clients.map((c) => c.name).join(" and ")}` : ""}. Client pages, client reports and client emails are hidden.</li>
            {i.movingUp > 0 && <li>{plural(i.movingUp, "group", "groups")} inside move to the top. Sites, people and shifts stay.</li>}
            {wall?.anchor === "client" && <li>The wall by {lower(wall.name)} goes: every worker sees every open shift until you set a new wall.</li>}
          </ul>
          {i.logins.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>{plural(i.logins.length, "client login is", "client logins are")} removed and signed out</AlertTitle>
              <AlertDescription>
                <ul className="grid gap-0.5">
                  {i.logins.map((l) => (
                    <li key={l.userId}>
                      {l.name} ({l.email}), {l.clientName}
                    </li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
        </div>
      );
    action = {
      label: "Stop using clients",
      destructive: true,
      disabled: !p.canMoveWall || !i || !!i.problem,
      go: () => run(() => change.stopClients.mutateAsync(), "Clients turned off. Your groups are at the top now."),
    };
  } else if (now === "clients" && mode === "both" && clientLevel) {
    body = <p className="text-sm">Roster adds a client called {OUR_OWN_NAME} for your own locations. Put their groups and sites inside it. It gets no client logins, emails or surveys.</p>;
    action = {
      label: `Add ${OUR_OWN_NAME}`,
      go: () =>
        run(async () => {
          const made = (await change.addNode.mutateAsync({ levelId: clientLevel.id, name: OUR_OWN_NAME })) as { id: string };
          await change.patchNode.mutateAsync({ id: made.id, ourOwn: true });
        }, `${OUR_OWN_NAME} added.`),
    };
  } else if (now === "both" && mode === "clients") {
    body = <p className="text-sm">Open {ourOwn?.name ?? OUR_OWN_NAME} below and turn off "Our own locations", or delete it.</p>;
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="clients-title" dirty={false} fullScreenOnPhone className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle id="clients-title">Who do you schedule staff for?</DialogTitle>
        <DialogDescription>Client pages, client logins and client reports show only when you have clients.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-group">
        <OptionTiles
          name="client-mode"
          label="Who you schedule staff for"
          className="sm:grid-cols-3"
          value={mode}
          onValueChange={setMode}
          options={CLIENT_MODES.map((m) => ({ value: m, title: CLIENT_MODE_INFO[m].label, description: CLIENT_MODE_INFO[m].description, badge: m === now ? <Badge variant="secondary">Now</Badge> : undefined }))}
        />
        <div aria-live="polite">{body}</div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {action ? "Cancel" : "Close"}
        </Button>
        {action && (
          <Button type="button" variant={action.destructive ? "destructive" : "default"} disabled={action.disabled} onClick={async () => (await action.go()) && onClose()}>
            {action.label}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

function LevelsDialog({ p, change, open, onOpenChange }: { p: StructurePage; change: Change; open: boolean; onOpenChange: (o: boolean) => void }) {
  const run = useRun();
  const confirm = useConfirm();
  const [name, setName] = React.useState("");
  const [above, setAbove] = React.useState("");
  const levels = [...p.levels].sort((a, b) => a.position - b.position);
  const ids = levels.map((l) => l.id);
  const move = (i: number, by: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    return run(() => change.orderLevels.mutateAsync(next), "Levels reordered.");
  };
  const bottom = levels[levels.length - 1];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="levels-title" dirty={false} fullScreenOnPhone className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle id="levels-title">Edit levels</DialogTitle>
        <DialogDescription>
          Top first. Providers and Chief Scribes belong to the lowest level, {bottom ? lower(bottom.plural) : "divisions"}. Add your own levels, like regions or health systems, anywhere above
          it. Renames save when you leave the box.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-group">
        <ol className="grid gap-stack">
          {levels.map((l, i) => (
            <LevelRow
              key={l.id}
              level={l}
              count={p.nodes.filter((n) => n.levelId === l.id).length}
              first={i === 0}
              last={i >= levels.length - 2}
              onUp={() => move(i, -1)}
              onDown={() => move(i, 1)}
              onRename={(v) => run(() => change.patchLevel.mutateAsync({ id: l.id, ...v }), `Renamed to ${v.name}.`)}
              onRemove={async () => {
                const ok = await confirm({
                  title: `Remove ${l.plural}?`,
                  description: "Its groups go, and whatever was inside them moves up a level. Sites and people stay.",
                  confirmLabel: `Remove ${l.plural}`,
                  destructive: true,
                });
                if (ok) await run(() => change.deleteLevel.mutateAsync(l.id), `${l.plural} removed.`);
              }}
            />
          ))}
        </ol>
        <form
          className="bg-muted/40 grid gap-stack rounded-md border border-dashed p-3 sm:flex sm:flex-wrap sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = name.trim();
            if (!v) return;
            if (await run(() => change.addLevel.mutateAsync({ name: v, ...(above ? { aboveLevelId: above } : {}) }), `${v} added.`)) setName("");
          }}
        >
          <Field label="New level name" htmlFor="new-level">
            <Input id="new-level" value={name} onChange={(e) => setName(e.target.value)} placeholder="Region" className="sm:w-44" maxLength={80} />
          </Field>
          <Field label="Put it above" htmlFor="new-level-above">
            <NativeSelect id="new-level-above" value={above} onChange={(e) => setAbove(e.target.value)} className="sm:w-44">
              <option value="">{bottom?.plural ?? "Divisions"}</option>
              {levels.slice(0, -1).map((l) => (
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
      </DialogBody>
      <DialogFooter>
        <Button type="button" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function LevelRow({
  level,
  count,
  first,
  last,
  onUp,
  onDown,
  onRename,
  onRemove,
}: {
  level: StructureLevel;
  count: number;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onRename: (v: { name: string; plural: string }) => Promise<unknown>;
  onRemove: () => void;
}) {
  const [name, setName] = React.useState(level.name);
  const [many, setMany] = React.useState(level.plural);
  React.useEffect(() => {
    setName(level.name);
    setMany(level.plural);
  }, [level.name, level.plural]);
  const save = () => {
    const v = { name: name.trim(), plural: many.trim() };
    if (!v.name || !v.plural) return (setName(level.name), setMany(level.plural));
    if (v.name !== level.name || v.plural !== level.plural) void onRename(v);
  };
  const isBottom = level.anchor === "division";
  return (
    <li className="grid gap-stack rounded-md border p-3 sm:flex sm:flex-wrap sm:items-end">
      <Field label="One" htmlFor={`lvl-${level.id}-name`}>
        <Input id={`lvl-${level.id}-name`} value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} className="sm:w-36" maxLength={80} />
      </Field>
      <Field label="Several" htmlFor={`lvl-${level.id}-plural`}>
        <Input id={`lvl-${level.id}-plural`} value={many} onChange={(e) => setMany(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} className="sm:w-36" maxLength={80} />
      </Field>
      <div className="flex flex-1 flex-wrap items-center gap-inner sm:self-center">
        {level.anchor === "client" && <Badge variant="secondary">Client logins and reports</Badge>}
        {isBottom && <Badge variant="secondary">Providers and chiefs</Badge>}
        {level.walls && <Badge variant="brand">Wall</Badge>}
        <span className="text-muted-foreground text-sm">{plural(count, "group", "groups")}</span>
      </div>
      <div className="flex gap-inner sm:ms-auto">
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
    </li>
  );
}

/** Choosing the wall shows what each choice means before anything moves. */
function WallDialog({ p, change, onClose }: { p: StructurePage; change: Change; onClose: () => void }) {
  const run = useRun();
  const current = wallOf(p)?.id ?? "";
  const [value, setValue] = React.useState(current);
  const levels = [...p.levels].sort((a, b) => a.position - b.position);
  const chosen = levels.find((l) => l.id === value);
  const options = [
    ...levels.map((l) => {
      const n = p.nodes.filter((x) => x.levelId === l.id).length;
      return {
        id: l.id,
        title: `By ${lower(l.name)}`,
        detail: `${plural(n, `${lower(l.name)} walled off`, `${lower(l.plural)} walled off from each other`)}, each with its own home chat.`,
      };
    }),
    { id: "", title: "No wall", detail: "Everyone sees every open shift, every other worker and the Main chat." },
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="wall-title" className="sm:max-w-lg">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (value === current) return onClose();
          if (await run(() => change.setWall.mutateAsync(value || null), chosen ? `Workers are walled apart by ${lower(chosen.name)}.` : "The wall is gone.")) onClose();
        }}
      >
        <DialogHeader>
          <DialogTitle id="wall-title">Where workers are walled apart</DialogTitle>
          <DialogDescription>Workers in different groups at this level never see each other's open shifts, names or chats. Managers still see the groups they're assigned to.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className="grid gap-stack">
            <legend className="sr-only">Wall workers apart by</legend>
            {options.map((o) => (
              <label
                key={o.id || "none"}
                className={cn("flex cursor-pointer items-start gap-stack rounded-md border p-3 text-sm", value === o.id ? "border-brand bg-brand/6" : "hover:bg-muted/50")}
              >
                <input type="radio" name="wall" value={o.id} checked={value === o.id} onChange={() => setValue(o.id)} className="accent-brand mt-0.5 size-4" />
                <span className="grid gap-0.5">
                  <span className="font-medium">
                    {o.title}
                    {o.id === current && <span className="text-muted-foreground font-normal"> (now)</span>}
                  </span>
                  <span className="text-muted-foreground">{o.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {value !== current && (
            <Alert variant="warning" className="mt-group">
              <AlertTitle>This changes what every worker sees</AlertTitle>
              <AlertDescription>
                {chosen
                  ? `Home chats become one per ${lower(chosen.name)}; old ones are archived, not deleted. Open shifts and the scribe list follow the new wall right away.`
                  : "The Main chat comes back and every home chat is archived. Every worker sees every open shift."}
              </AlertDescription>
            </Alert>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={value === current}>
            {chosen ? "Move the wall" : "Take the wall away"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

// --- Things without a place --------------------------------------------------

/** Sites and groups that aren't placed yet, so nobody has to hunt for them in the tree. */
function NeedsAHome({ p, change, onPick }: { p: StructurePage; change: Change; onPick: (id: string) => void }) {
  const run = useRun();
  // A site in no group only matters while there are walled groups it could be kept inside.
  const wall = wallOf(p);
  const sites = wall && p.nodes.some((n) => n.levelId === wall.id) ? p.sites.filter((s) => !s.nodeId) : [];
  const groups = p.nodes.filter((n) => unplaced(p, n));
  if (!p.canEdit || (!sites.length && !groups.length)) return null;
  const options = [...p.nodes].sort((a, b) => pathOf(p, a.id).localeCompare(pathOf(p, b.id))).map((n) => ({ value: n.id, label: pathOf(p, n.id), detail: levelById(p).get(n.levelId)?.name }));
  return (
    <Alert variant="warning">
      <MapPin aria-hidden />
      <AlertTitle>{[sites.length ? plural(sites.length, "site", "sites") : null, groups.length ? plural(groups.length, "group", "groups") : null].filter(Boolean).join(" and ")} not placed yet</AlertTitle>
      <AlertDescription className="grid gap-stack">
        <p>{sites.length ? "A site in no group is open to every worker. " : ""}Put each one where it belongs.</p>
        <ul className="grid w-full max-w-xl gap-inner">
          {sites.map((s) => (
            <li key={s.id} className="grid items-center gap-inner sm:grid-cols-[minmax(0,1fr)_18rem]">
              <span className="text-foreground font-medium">{s.name}</span>
              <Combobox aria-label={`Group for ${s.name}`} value="" placeholder="Choose a group" options={options} onValueChange={(v) => v && run(() => change.setSite.mutateAsync({ siteId: s.id, nodeId: v }), `${s.name} placed.`)} />
            </li>
          ))}
          {groups.map((n) => (
            <li key={n.id} className="grid items-center gap-inner sm:grid-cols-[minmax(0,1fr)_18rem]">
              <span className="text-foreground font-medium">
                {n.name} <span className="text-muted-foreground font-normal">{levelById(p).get(n.levelId)?.name}</span>
              </span>
              <Button size="sm" variant="outline" className="justify-self-start" onClick={() => onPick(n.id)}>
                Place it
              </Button>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

// --- Groups: tree and details ------------------------------------------------

function GroupsCard({ p, change, selected, onSelect }: { p: StructurePage; change: Change; selected: string | null; onSelect: (id: string | null) => void }) {
  const run = useRun();
  const isWide = useIsWide();
  const [query, setQuery] = React.useState("");
  const [adding, setAdding] = React.useState<{ levelId: string; parentId: string } | null>(null);
  const levels = levelById(p);
  const top = [...p.levels].sort((a, b) => a.position - b.position)[0];
  const items = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    // While searching, keep the groups that match and the groups above them.
    const keep = new Set<string>();
    if (q) for (const n of p.nodes) if (n.name.toLowerCase().includes(q)) for (const a of chainOf(p, n.id)) keep.add(a.id);
    const toItem = (n: StructureNodeView): TreeItem => {
      const level = levels.get(n.levelId);
      const kids = p.nodes.filter((c) => c.parentId === n.id && (!q || keep.has(c.id))).sort((a, b) => a.name.localeCompare(b.name));
      const parts = [level?.name, n.siteIds.length ? plural(n.siteIds.length, "site", "sites") : null].filter(Boolean);
      return {
        id: n.id,
        label: (
          <span className="inline-flex items-center gap-1.5">
            {level?.walls && <Lock className="text-brand size-3.5 shrink-0" aria-label="Walled" />}
            {n.name}
          </span>
        ),
        text: n.name,
        badge: unplaced(p, n) ? <Badge variant="attention">Not placed</Badge> : n.ourOwn ? <Badge variant="secondary">{OUR_OWN_NAME}</Badge> : undefined,
        meta: parts.join(" · "),
        children: kids.map(toItem),
      };
    };
    const ids = new Set(p.nodes.map((n) => n.id));
    return p.nodes
      .filter((n) => (!n.parentId || !ids.has(n.parentId)) && (!q || keep.has(n.id)))
      .sort((a, b) => (levels.get(a.levelId)?.position ?? 0) - (levels.get(b.levelId)?.position ?? 0) || a.name.localeCompare(b.name))
      .map(toItem);
  }, [p, levels, query]);
  const node = p.nodes.find((n) => n.id === selected);
  const panel = node ? (
    <GroupPanel key={node.id} p={p} change={change} node={node} onSelect={onSelect} onAddInside={(levelId) => setAdding({ levelId, parentId: node.id })} />
  ) : (
    <EmptyState icon={FolderTree} title="Pick a group" size="compact">
      Its sites, managers and the groups inside it show here.
    </EmptyState>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Groups</CardTitle>
        <CardDescription>Every client, division and group of your own, inside the one above it. Pick one to change it.</CardDescription>
      </CardHeader>
      <CardContent className={cn("grid gap-group", isWide && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]")}>
        <div className="grid content-start gap-stack">
          <div className="flex flex-wrap gap-inner">
            <div className="border-input bg-background flex h-9 min-w-0 flex-1 items-center rounded-md border ps-2.5 text-sm pointer-coarse:h-11">
              <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
              <input type="search" aria-label="Find a group" placeholder="Find a group" value={query} onChange={(e) => setQuery(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-2 outline-none" />
            </div>
            {p.canEdit && top && (
              <Button variant="outline" onClick={() => setAdding({ levelId: top.id, parentId: "" })}>
                <Plus aria-hidden /> Add group
              </Button>
            )}
          </div>
          {items.length ? (
            <Tree items={items} label="Your structure" selectedId={selected} onSelect={onSelect} className="max-h-[32rem] overflow-y-auto" />
          ) : (
            <p className="text-muted-foreground text-sm">{query ? `No group matches “${query.trim()}”.` : "No groups yet."}</p>
          )}
        </div>
        {isWide ? (
          <section aria-label={node ? node.name : "Group details"} className="bg-muted/30 rounded-md border p-4">
            {panel}
          </section>
        ) : (
          node && (
            <Dialog open onOpenChange={(o) => !o && onSelect(null)} aria-label={node.name} dirty={false} fullScreenOnPhone>
              <DialogBody>{panel}</DialogBody>
            </Dialog>
          )
        )}
      </CardContent>
      {adding && (
        <AddGroupDialog
          key={`${adding.levelId}-${adding.parentId}`}
          p={p}
          initial={adding}
          onClose={() => setAdding(null)}
          onAdd={async (v) => {
            try {
              const r = (await change.addNode.mutateAsync(v)) as { id: string };
              onSelect(r.id);
              return true;
            } catch (e) {
              await run(() => Promise.reject(e));
              return false;
            }
          }}
        />
      )}
    </Card>
  );
}

function GroupPanel({
  p,
  change,
  node,
  onSelect,
  onAddInside,
}: {
  p: StructurePage;
  change: Change;
  node: StructureNodeView;
  onSelect: (id: string | null) => void;
  onAddInside: (levelId: string) => void;
}) {
  const run = useRun();
  const confirm = useConfirm();
  const levels = levelById(p);
  const level = levels.get(node.levelId);
  const below = levelBelow(p, node.levelId);
  const [name, setName] = React.useState(node.name);
  React.useEffect(() => setName(node.name), [node.name]);
  const chain = chainOf(p, node.id);
  const wall = wallOf(p);
  const walledBy = wall ? chain.find((n) => n.levelId === wall.id) : undefined;
  const kids = p.nodes.filter((n) => n.parentId === node.id).sort((a, b) => a.name.localeCompare(b.name));
  const sites = p.sites.filter((s) => s.nodeId === node.id);
  const above = new Set(chain.slice(1).map((n) => n.id));
  const direct = p.managers.filter((m) => m.nodeIds.includes(node.id));
  const inherited = p.managers.filter((m) => !m.nodeIds.includes(node.id) && m.nodeIds.some((id) => above.has(id)));
  const canAssign = p.managers.filter((m) => m.role !== "account_manager" && assignable(p, m) && !m.nodeIds.includes(node.id));
  const parents = parentsFor(p, node.levelId, node.id);
  const nodeName = new Map(p.nodes.map((n) => [n.id, n.name]));

  const rename = () => {
    const v = name.trim();
    if (!v) return setName(node.name);
    if (v !== node.name) void run(() => change.patchNode.mutateAsync({ id: node.id, name: v }), "Renamed.");
  };

  return (
    <div className="grid gap-group">
      <div className="grid gap-inner">
        {chain.length > 1 && (
          <nav aria-label="Path" className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
            {chain
              .slice(1)
              .reverse()
              .map((a) => (
                <React.Fragment key={a.id}>
                  <button type="button" className="hover:text-foreground underline-offset-2 hover:underline" onClick={() => onSelect(a.id)}>
                    {a.name}
                  </button>
                  <ChevronRight className="size-3.5" aria-hidden />
                </React.Fragment>
              ))}
          </nav>
        )}
        {p.canEdit ? (
          <Input
            aria-label="Group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())}
            maxLength={80}
            className="h-10 text-base font-semibold"
          />
        ) : (
          <h3 className="text-lg font-semibold">{node.name}</h3>
        )}
        <div className="flex flex-wrap items-center gap-inner text-sm">
          <Badge variant="outline">{level?.name ?? "Group"}</Badge>
          {level?.anchor === "division" && <span className="text-muted-foreground">{plural(node.providerCount, "provider", "providers")}</span>}
          {walledBy && (
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <Lock className="text-brand size-3.5" aria-hidden />
              {walledBy.id === node.id ? `Walled off: its workers only see each other` : `Inside the wall of ${walledBy.name}`}
            </span>
          )}
        </div>
      </div>

      {level?.anchor === "client" && (
        <div className="flex items-start justify-between gap-stack rounded-md border p-3">
          <div className="grid gap-0.5">
            <span id={`our-own-${node.id}`} className="text-sm font-medium">
              Our own locations
            </span>
            <span className="text-muted-foreground text-sm">Your company's own sites and people, not a client. No client logins, emails, surveys or health score.</span>
          </div>
          <Switch
            aria-labelledby={`our-own-${node.id}`}
            checked={!!node.ourOwn}
            disabled={!p.canEdit}
            onCheckedChange={(v) => run(() => change.patchNode.mutateAsync({ id: node.id, ourOwn: v }), v ? `${node.name} is marked as your own.` : `${node.name} is a client again.`)}
          />
        </div>
      )}

      {p.canEdit && parents.length > 0 && (
        <Field label="Inside" htmlFor={`parent-${node.id}`}>
          <Combobox
            id={`parent-${node.id}`}
            value={node.parentId ?? ""}
            allowClear
            placeholder="Not placed"
            options={parents.map((n) => ({ value: n.id, label: pathOf(p, n.id), detail: levels.get(n.levelId)?.name }))}
            onValueChange={(v) =>
              (v || null) !== node.parentId &&
              run(() => change.patchNode.mutateAsync({ id: node.id, parentId: v || null }), v ? `Moved inside ${nodeName.get(v)}.` : "Taken out of its group.")
            }
          />
        </Field>
      )}

      {below && (
        <PanelSection title={`${below.plural} inside`} count={kids.length}>
          {kids.length > 0 && (
            <ul className="grid gap-1">
              {kids.map((k) => (
                <li key={k.id}>
                  <button type="button" className="hover:bg-muted flex w-full items-center justify-between rounded-md px-2 py-1.5 text-start text-sm" onClick={() => onSelect(k.id)}>
                    <span className="truncate">{k.name}</span>
                    <span className="text-muted-foreground text-xs">{levels.get(k.levelId)?.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {p.canEdit && (
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => onAddInside(below.id)}>
              <Plus aria-hidden /> Add {lower(below.name)} here
            </Button>
          )}
        </PanelSection>
      )}

      <PanelSection title="Sites" count={sites.length}>
        {sites.length > 0 && (
          <ul className="grid gap-1">
            {sites.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-inner rounded-md px-2 py-1 text-sm">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <MapPin className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{s.name}</span>
                </span>
                {p.canEdit && (
                  <Button size="icon" variant="ghost" className="size-7" aria-label={`Take ${s.name} out of ${node.name}`} onClick={() => run(() => change.setSite.mutateAsync({ siteId: s.id, nodeId: null }), `${s.name} taken out.`)}>
                    <X aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {p.canEdit && (
          <Combobox
            aria-label={`Add a site to ${node.name}`}
            value=""
            placeholder="Add a site"
            nativeUpTo={0}
            options={p.sites
              .filter((s) => s.nodeId !== node.id)
              .map((s) => ({ value: s.id, label: s.name, detail: s.nodeId ? `Now in ${pathOf(p, s.nodeId)}` : "Not placed" }))}
            onValueChange={(v) => v && run(() => change.setSite.mutateAsync({ siteId: v, nodeId: node.id }), `${p.sites.find((s) => s.id === v)?.name} added to ${node.name}.`)}
          />
        )}
      </PanelSection>

      <PanelSection title="Managers" count={direct.length}>
        {direct.length + inherited.length > 0 ? (
          <ul className="grid gap-1">
            {[...direct, ...inherited].map((m) => {
              const via = !m.nodeIds.includes(node.id) ? chain.find((a) => m.nodeIds.includes(a.id)) : undefined;
              return (
                <li key={m.userId} className="flex items-center justify-between gap-inner rounded-md px-2 py-1 text-sm">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <UserRound className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{m.name}</span>
                    <span className="text-muted-foreground truncate">
                      {m.roleName ?? ROLE_LABELS[m.role as Role]}
                      {via ? `, through ${via.name}` : ""}
                    </span>
                  </span>
                  {!via && assignable(p, m) && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={`Take ${m.name} off ${node.name}`}
                      onClick={() => run(() => change.setManager.mutateAsync({ userId: m.userId, nodeIds: m.nodeIds.filter((id) => id !== node.id) }), `${m.name} taken off ${node.name}.`)}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground px-2 text-sm">Nobody assigned here. Senior Account Managers always see it.</p>
        )}
        {canAssign.length > 0 && (
          <Combobox
            aria-label={`Assign someone to ${node.name}`}
            value=""
            placeholder="Assign someone"
            nativeUpTo={0}
            options={canAssign.map((m) => ({ value: m.userId, label: m.name, detail: m.roleName ?? ROLE_LABELS[m.role as Role] }))}
            onValueChange={(v) => {
              const m = canAssign.find((x) => x.userId === v);
              if (m) void run(() => change.setManager.mutateAsync({ userId: m.userId, nodeIds: [...m.nodeIds, node.id] }), `${m.name} assigned to ${node.name}.`);
            }}
          />
        )}
      </PanelSection>

      {p.canEdit && (
        <div className="border-t pt-group">
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={async () => {
              const ok = await confirm({
                title: `Delete ${node.name}?`,
                description:
                  [
                    kids.length ? `The ${plural(kids.length, "group", "groups")} inside move up a level.` : null,
                    sites.length ? `Its ${plural(sites.length, "site moves", "sites move")} up a level.` : null,
                    level?.anchor === "client" && !node.ourOwn ? "Its client page, logins and reports go too." : null,
                    level?.anchor === "division" ? "Its providers are left with no division and its chiefs lose it." : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || "Nothing else changes.",
                confirmLabel: `Delete ${node.name}`,
                destructive: true,
              });
              if (ok && (await run(() => change.deleteNode.mutateAsync(node.id), `${node.name} deleted.`))) onSelect(node.parentId);
            }}
          >
            <Trash2 aria-hidden /> Delete {lower(level?.name ?? "group")}
          </Button>
        </div>
      )}
    </div>
  );
}

function PanelSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="grid gap-inner">
      <h4 className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
        {title} <span className="tabular-nums">{count}</span>
      </h4>
      {children}
    </section>
  );
}

function AddGroupDialog({
  p,
  initial,
  onClose,
  onAdd,
}: {
  p: StructurePage;
  initial: { levelId: string; parentId: string };
  onClose: () => void;
  onAdd: (v: { levelId: string; parentId: string | null; name: string }) => Promise<boolean>;
}) {
  const [levelId, setLevelId] = React.useState(initial.levelId);
  const [parentId, setParentId] = React.useState(initial.parentId);
  const [name, setName] = React.useState("");
  const parents = parentsFor(p, levelId);
  const level = p.levels.find((l) => l.id === levelId);
  const levels = [...p.levels].sort((a, b) => a.position - b.position);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="add-group-title" className="sm:max-w-md">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || !levelId) return;
          if (await onAdd({ levelId, parentId: parentId || null, name: name.trim() })) onClose();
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
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {parents.length > 0 && (
            <Field label="Inside" htmlFor="group-parent">
              <NativeSelect id="group-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Nothing yet</option>
                {parents.map((n) => (
                  <option key={n.id} value={n.id}>
                    {pathOf(p, n.id)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Name" htmlFor="group-name">
            <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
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

// --- People: the same assignments, seen by person ----------------------------

function PeopleCard({ p, change, onPick }: { p: StructurePage; change: Change; onPick: (id: string) => void }) {
  const run = useRun();
  const [editing, setEditing] = React.useState<string | null>(null);
  const people = p.managers.filter((m) => m.role !== "account_manager");
  const who = people.find((m) => m.userId === editing);
  const byId = nodeById(p);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Who's assigned where</CardTitle>
        <CardDescription>A Chief Scribe runs every division inside the groups they're given. A Senior Chief Scribe with no groups sees everything. Senior Account Managers always see everything.</CardDescription>
      </CardHeader>
      <CardContent>
        {people.length ? (
          <ul className="divide-y">
            {people.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-stack py-2.5 first:pt-0 last:pb-0">
                <div className="grid min-w-0 gap-1">
                  <span className="text-sm font-medium">
                    {m.name} <span className="text-muted-foreground font-normal">{m.roleName ?? ROLE_LABELS[m.role as Role]}</span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {m.nodeIds.length ? (
                      m.nodeIds.map((id) => (
                        <button key={id} type="button" className="bg-muted hover:bg-muted/70 rounded px-1.5 py-0.5 text-xs" onClick={() => onPick(id)}>
                          {byId.get(id)?.name ?? "?"}
                        </button>
                      ))
                    ) : (
                      <span className="text-muted-foreground text-xs">{m.role === "senior_chief" ? "Sees everything" : "Nothing yet"}</span>
                    )}
                  </span>
                </div>
                {assignable(p, m) && (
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
      {who && <AssignDialog key={who.userId} p={p} person={who} onClose={() => setEditing(null)} onSave={(nodeIds) => run(() => change.setManager.mutateAsync({ userId: who.userId, nodeIds }), `${who.name} saved.`)} />}
    </Card>
  );
}

/** Ticks laid out as the tree, so a person is placed the way the company is shaped. */
function AssignDialog({ p, person, onClose, onSave }: { p: StructurePage; person: Manager; onClose: () => void; onSave: (ids: string[]) => Promise<boolean> }) {
  const [ids, setIds] = React.useState(new Set(person.nodeIds));
  const [query, setQuery] = React.useState("");
  const levels = levelById(p);
  const rows = React.useMemo(() => {
    const out: { n: StructureNodeView; depth: number }[] = [];
    const ids = new Set(p.nodes.map((n) => n.id));
    const walk = (n: StructureNodeView, depth: number) => {
      out.push({ n, depth });
      for (const c of p.nodes.filter((x) => x.parentId === n.id).sort((a, b) => a.name.localeCompare(b.name))) walk(c, depth + 1);
    };
    p.nodes
      .filter((n) => !n.parentId || !ids.has(n.parentId))
      .sort((a, b) => (levels.get(a.levelId)?.position ?? 0) - (levels.get(b.levelId)?.position ?? 0) || a.name.localeCompare(b.name))
      .forEach((n) => walk(n, 0));
    return out;
  }, [p, levels]);
  const q = query.trim().toLowerCase();
  // A tick on a group already covers everything inside it.
  const covered = new Set<string>();
  for (const id of ids) for (const s of subtreeIds(p, id)) if (s !== id) covered.add(s);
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
        <DialogBody className="grid gap-stack">
          <Input type="search" aria-label="Find a group" placeholder="Find a group" value={query} onChange={(e) => setQuery(e.target.value)} />
          <fieldset className="grid gap-1">
            <legend className="sr-only">Groups</legend>
            {rows
              .filter((r) => !q || pathOf(p, r.n.id).toLowerCase().includes(q))
              .map(({ n, depth }) => (
                <label key={n.id} className="hover:bg-muted/50 flex items-center gap-inner rounded px-1 py-1 text-sm" style={{ paddingInlineStart: q ? undefined : `calc(var(--spacing) * ${1 + depth * 5})` }}>
                  <Checkbox
                    checked={ids.has(n.id) || covered.has(n.id)}
                    disabled={covered.has(n.id)}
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
                    {q ? pathOf(p, n.id) : n.name} <span className="text-muted-foreground">{levels.get(n.levelId)?.name}</span>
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
