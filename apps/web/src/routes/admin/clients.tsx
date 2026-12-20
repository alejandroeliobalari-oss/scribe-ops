/**
 * Clients page (docs/adr/0035). A Client is a university or health system (e.g. University of
 * Miami) with its Sites, its Divisions (which group its Providers), its Scribes and its home chat.
 * Scribes of different Clients never see each other in Roster. Senior roles set Clients up; the
 * Senior Account Manager also picks which Clients each Senior Chief Scribe looks after.
 */
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Building2, KeyRound, MessageCircle, Network, Plus, Trash2 } from "lucide-react";
import { ClientWallDiagram } from "@/features/directory/client-wall";
import { ClientsOverview } from "@/features/client-success/overview";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { TabsContent } from "@/components/ui/tabs";
import type { ClientLoginView, ClientOverview, ClientsPage as ClientsPageData, Site } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, patch, post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { BASE, errText, put, useAct } from "@/features/client-reports/api";
import { useWords } from "@/lib/words";

const OVERVIEW = liveKey("site", "clients-overview");
const KEYS: unknown[][] = [[...OVERVIEW], [...liveKey("site", "clients")], [...liveKey("site")], ["chat"]];

export function ClientsPage() {
  const w = useWords();
  const [tab, setTab] = usePageTab(["overview", "setup"] as const, "overview");
  return (
    <div className="space-y-4">
      <PageHeader
        title={w.Clients}
        description={`How each health system you staff is doing, and how they're set up. ${w.Workers} of one ${w.client} never see another ${w.client}'s shifts, people or chats.`}
        actions={
          <Button variant="outline" asChild>
            <Link to="/organization">
              <Network /> See the whole organization
            </Link>
          </Button>
        }
      />
      <PageTabs
        label="Clients sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "overview", label: "Overview" },
          { value: "setup", label: "Setup" },
        ]}
      >
        <TabsContent value="overview" className="space-y-4">
          <ClientsOverview />
        </TabsContent>
        <TabsContent value="setup" className="space-y-4">
          <ClientsSetup />
        </TabsContent>
      </PageTabs>
    </div>
  );
}

function ClientsSetup() {
  const page = useQuery({ queryKey: OVERVIEW, queryFn: () => get<ClientsPageData>("/api/clients/overview") });
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const canEdit = useCan("edit_directory");
  const [editing, setEditing] = useState<ClientOverview | "new" | null>(null);
  const data = page.data;
  const allDivisions = data ? [...data.clients.flatMap((c) => c.divisions.map((d) => ({ id: d.id, name: d.name, client: c.name }))), ...data.unplacedDivisions.map((d) => ({ ...d, client: null }))] : [];
  return (
    <div className="space-y-4">
      {canEdit && !editing && (
        <Button onClick={() => setEditing("new")}>
          <Plus /> Add client
        </Button>
      )}
      {editing && data && (
        <ClientEditor
          client={editing === "new" ? null : editing}
          sites={sites.data ?? []}
          siteOwner={new Map(data.clients.flatMap((c) => c.sites.map((s) => [s.id, c.name] as const)))}
          divisions={allDivisions}
          onDone={() => setEditing(null)}
        />
      )}
      {page.isPending && <Skeleton className="h-32" />}
      {page.isError && <QueryError message="Couldn't load clients." onRetry={() => page.refetch()} />}
      {data && data.clients.length === 0 && !editing && (
        <EmptyState
          icon={Building2}
          title="No clients yet"
          action={<ClientWallDiagram className="max-w-form text-left" />}
        >
          Until you add one, every scribe sees every site. Add a client, give it its sites and divisions, and its scribes get their own home chat.
        </EmptyState>
      )}
      <div className="grid gap-stack lg:grid-cols-2">
        {data?.clients.map((c) => (
          <ClientCard key={c.id} client={c} canEdit={canEdit} onEdit={() => setEditing(c)} />
        ))}
      </div>
      {data && data.clients.length > 0 && <Unplaced data={data} />}
      {data && data.seniorChiefs.length > 0 && data.clients.length > 0 && <SeniorChiefs data={data} />}
      {data && data.clients.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              <h2>Who sees what</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ClientWallDiagram names={data.clients.length > 1 ? [data.clients[0]!.name, data.clients[1]!.name] : [data.clients[0]!.name, "Another client"]} className="max-w-form" />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ClientCard({ client, canEdit, onEdit }: { client: ClientOverview; canEdit: boolean; onEdit: () => void }) {
  const canManageTeam = useCan("team");
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-stack space-y-0">
        <div className="min-w-0">
          <CardTitle className="text-base">
            <h2>
              {client.internal ? (
                // "Our own" locations (docs/adr/0067): not a client to look after, so no client page.
                <span className="inline-flex items-center gap-inner">
                  {client.name} <Badge variant="secondary">Our own</Badge>
                </span>
              ) : (
                <Link to={`/clients/${client.id}`} className="hover:underline">
                  {client.name}
                </Link>
              )}
            </h2>
          </CardTitle>
          <CardDescription>
            {client.sites.length} {client.sites.length === 1 ? "site" : "sites"} · {client.divisions.length} {client.divisions.length === 1 ? "division" : "divisions"} · {client.scribeCount}{" "}
            {client.scribeCount === 1 ? "scribe" : "scribes"}
          </CardDescription>
        </div>
        {canEdit && (
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`Edit ${client.name}`}>
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div>
          <div className="text-muted-foreground mb-1 text-xs font-medium">Sites</div>
          {client.sites.length ? (
            <div className="flex flex-wrap gap-inner">
              {client.sites.map((s) => (
                <Badge key={s.id} variant="secondary">
                  {s.name}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">No sites yet</p>
          )}
        </div>
        <div>
          <div className="text-muted-foreground mb-1 text-xs font-medium">Divisions</div>
          {client.divisions.length ? (
            <ul className="space-y-0.5">
              {client.divisions.map((d) => (
                <li key={d.id}>
                  <span className="font-medium">{d.name}</span>
                  <span className="text-muted-foreground"> · {d.chiefs.length ? d.chiefs.join(", ") : "no Chief Scribe yet"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No divisions yet</p>
          )}
        </div>
        <div className="flex flex-wrap gap-inner">
          {!client.internal && (
            <Button asChild variant="outline" size="sm">
              <Link to={`/clients/${client.id}/dashboard`}>
                <BarChart3 /> Client dashboard
              </Link>
            </Button>
          )}
          {client.chatChannelId && (
            <Button asChild variant="outline" size="sm">
              <Link to={`/chat/${client.chatChannelId}`}>
                <MessageCircle /> Home chat
              </Link>
            </Button>
          )}
        </div>
        {canManageTeam && !client.internal && <ClientLogins client={client} />}
      </CardContent>
    </Card>
  );
}

/**
 * Client logins (docs/adr/0036): people at the Client who sign in with Google and see only this
 * Client's metrics dashboard. No scribe names, pay or attendance details.
 */
function ClientLogins({ client }: { client: ClientOverview }) {
  const key = ["client-logins", client.id];
  const list = useQuery({ queryKey: key, queryFn: () => get<ClientLoginView[]>(`/api/client-portal/clients/${client.id}/logins`) });
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const add = useAct(() => post<ClientLoginView>(`/api/client-portal/clients/${client.id}/logins`, { name, email }), [key]);
  const remove = useAct((userId: string) => del(`/api/client-portal/clients/${client.id}/logins/${userId}`), [key]);
  const signInLink = `${window.location.origin}/login`;
  return (
    <div className="border-t pt-3">
      <div className="mb-1 flex items-center justify-between gap-stack">
        <div className="text-muted-foreground flex items-center gap-1 text-xs font-medium">
          <KeyRound className="size-3.5" aria-hidden /> Client logins
        </div>
        {!adding && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add login
          </Button>
        )}
      </div>
      <p className="text-muted-foreground mb-2 text-xs">People at {client.name} who sign in with Google to see this client's dashboard. They never see scribe names, pay or attendance details.</p>
      {list.isPending ? (
        <Skeleton className="h-6" />
      ) : list.data?.length ? (
        <ul className="space-y-1">
          {list.data.map((l) => (
            <li key={l.userId} className="flex items-center justify-between gap-stack">
              <span className="min-w-0 truncate">
                <span className="font-medium">{l.name}</span> <span className="text-muted-foreground">{l.email}</span>
                {!l.hasSignedIn && (
                  <Badge variant="secondary" className="ml-2">
                    Not signed in yet
                  </Badge>
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                aria-label={`Remove ${l.name}'s login`}
                onClick={async () =>
                  (await confirm({ title: `Remove ${l.name}'s login?`, description: `They're signed out everywhere and can't open ${client.name}'s dashboard again unless you add them back.`, confirmLabel: "Remove login", destructive: true })) &&
                  remove.mutate(l.userId, { onSuccess: () => toast("Login removed."), onError: (e) => toast(errText(e)) })
                }
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No logins yet</p>
      )}
      {adding && (
        <form
          className="mt-2 grid gap-stack sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined, {
              onSuccess: () => {
                toast(`Added. Send ${name} the sign-in link: ${signInLink}`);
                setName("");
                setEmail("");
                setAdding(false);
              },
              onError: (err) => toast(errText(err)),
            });
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor={`cl-name-${client.id}`}>Name</Label>
            <Input id={`cl-name-${client.id}`} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`cl-email-${client.id}`}>Work email</Label>
            <Input id={`cl-email-${client.id}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" />
          </div>
          <div className="flex gap-inner">
            <Button type="submit" size="sm" disabled={add.isPending}>
              Add
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Unplaced({ data }: { data: ClientsPageData }) {
  const { unplacedSites: sites, unplacedDivisions: divisions, unplacedScribes: scribes } = data;
  if (!sites.length && !divisions.length && !scribes.length) return null;
  const list = (xs: { id: string; name: string }[]) => xs.map((x) => x.name).join(", ");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          <h2>Not in a client yet</h2>
        </CardTitle>
        <CardDescription>
          Sites here stay open to every scribe. A scribe joins a client through their home division, a site they're trained for, or a provider they're assigned to.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {sites.length > 0 && (
          <p>
            <span className="font-medium">Sites:</span> {list(sites)}
          </p>
        )}
        {divisions.length > 0 && (
          <p>
            <span className="font-medium">Divisions:</span> {list(divisions)}
          </p>
        )}
        {scribes.length > 0 && (
          <p>
            <span className="font-medium">Scribes:</span> {list(scribes.slice(0, 30))}
            {scribes.length > 30 && ` and ${scribes.length - 30} more`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SeniorChiefs({ data }: { data: ClientsPageData }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          <h2>Senior Chief Scribes</h2>
        </CardTitle>
        <CardDescription>
          Each Senior Chief Scribe sees only the clients ticked here. With none ticked they see every client. The Senior Account Manager always sees every client.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y px-0">
        {data.seniorChiefs.map((s) => (
          <SeniorRow key={s.userId} senior={s} clients={data.clients} canEdit={data.canAssignSeniors} />
        ))}
      </CardContent>
    </Card>
  );
}

function SeniorRow({ senior, clients, canEdit }: { senior: ClientsPageData["seniorChiefs"][number]; clients: ClientOverview[]; canEdit: boolean }) {
  const toast = useToast();
  const save = useAct((ids: string[]) => put(`/api/clients/seniors/${senior.userId}`, { clientIds: ids }), KEYS);
  const set = new Set(senior.clientIds);
  return (
    <div className="flex flex-col gap-stack px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="font-medium">{senior.name}</div>
      <div className="flex flex-wrap gap-x-group gap-y-inner">
        {clients.map((c) => (
          <label key={c.id} className="flex items-center gap-stack text-sm">
            <Checkbox
              checked={set.has(c.id)}
              disabled={!canEdit || save.isPending}
              aria-label={`${senior.name} looks after ${c.name}`}
              onChange={(e) => {
                const next = new Set(set);
                if (e.target.checked) next.add(c.id);
                else next.delete(c.id);
                save.mutate([...next], { onError: (err) => toast(errText(err)) });
              }}
            />
            {c.name}
          </label>
        ))}
        {set.size === 0 && <Badge variant="secondary">Every client</Badge>}
      </div>
    </div>
  );
}

function ClientEditor({
  client,
  sites,
  siteOwner,
  divisions,
  onDone,
}: {
  client: ClientOverview | null;
  sites: Site[];
  siteOwner: Map<string, string>;
  divisions: { id: string; name: string; client: string | null }[];
  onDone: () => void;
}) {
  const [name, setName] = useState(client?.name ?? "");
  const [pickedSites, setPickedSites] = useState<Set<string>>(new Set(client?.sites.map((s) => s.id) ?? []));
  const [pickedDivs, setPickedDivs] = useState<Set<string>>(new Set(client?.divisions.map((d) => d.id) ?? []));
  const toast = useToast();
  const confirm = useConfirm();
  const save = useAct(async () => {
    const body = { name: name.trim(), siteIds: [...pickedSites] };
    const id = client ? (await patch(`${BASE}/clients/${client.id}`, body), client.id) : (await post<{ id: string }>(`${BASE}/clients`, body)).id;
    await put(`/api/clients/${id}/divisions`, { divisionIds: [...pickedDivs] });
  }, KEYS);
  const remove = useAct(() => del(`${BASE}/clients/${client!.id}`), KEYS);
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        <div className="grid gap-inner sm:max-w-sm">
          <Label htmlFor="client-name">Client name</Label>
          <Input id="client-name" autoFocus placeholder="e.g. University of Miami" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Sites</legend>
          {sites.length === 0 && <p className="text-sm">No sites yet. Add them on the Sites page.</p>}
          <div className="grid gap-inner sm:grid-cols-2">
            {sites.map((s) => {
              const other = siteOwner.get(s.id);
              const elsewhere = other && other !== client?.name;
              return (
                <label key={s.id} className="flex items-center gap-stack text-sm">
                  <Checkbox checked={pickedSites.has(s.id)} onChange={(e) => setPickedSites(toggle(pickedSites, s.id, e.target.checked))} />
                  {s.name}
                  {elsewhere && !pickedSites.has(s.id) && <Badge variant="secondary">{other}</Badge>}
                  {elsewhere && pickedSites.has(s.id) && <span className="text-warning-foreground text-xs">moves from {other}</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Divisions</legend>
          {divisions.length === 0 && <p className="text-sm">No divisions yet. Add them in Settings, Team.</p>}
          <div className="grid gap-inner sm:grid-cols-2">
            {divisions.map((d) => {
              const elsewhere = d.client && d.client !== client?.name;
              return (
                <label key={d.id} className="flex items-center gap-stack text-sm">
                  <Checkbox checked={pickedDivs.has(d.id)} onChange={(e) => setPickedDivs(toggle(pickedDivs, d.id, e.target.checked))} />
                  {d.name}
                  {elsewhere && !pickedDivs.has(d.id) && <Badge variant="secondary">{d.client}</Badge>}
                  {elsewhere && pickedDivs.has(d.id) && <span className="text-warning-foreground text-xs">moves from {d.client}</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-stack">
          <Button disabled={!name.trim()} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (toast("Client saved."), onDone()), onError: (e) => toast(errText(e)) })}>
            Save
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {client && (
            <Button
              variant="ghost"
              className="text-destructive ml-auto"
              onClick={async () =>
                (await confirm({
                  title: `Delete ${client.name}?`,
                  description: `Its ${client.sites.length} site${client.sites.length === 1 ? "" : "s"} and ${client.divisions.length} division${client.divisions.length === 1 ? "" : "s"} stay, but no longer under this client, so its ${client.scribeCount} scribe${client.scribeCount === 1 ? "" : "s"} can see every unplaced site again. Its home chat and coverage commitment are deleted.`,
                  confirmLabel: "Delete client",
                  destructive: true,
                })) && remove.mutate(undefined, { onSuccess: () => (toast("Client deleted."), onDone()), onError: (e) => toast(errText(e)) })
              }
            >
              <Trash2 /> Delete
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
