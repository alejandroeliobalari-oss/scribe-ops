/**
 * Component gallery (TOK14, UI round 3 W2): every shared component in every state, in light and
 * dark. Linked from System health only. e2e/tests/components.spec.ts takes screenshots of each
 * section so the 177 screen files stop drifting apart. Nothing here saves anything.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { CalendarPlus, Copy, Inbox, Pencil, Trash2, UserRound } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { useConfirm } from "@/components/confirm";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DraftRestore } from "@/components/ui/draft-restore";
import { EmailInput, Field, NameInput, NumberField, PhoneInput, SearchField, focusFirstError } from "@/components/ui/field";
import { CardsSkeleton, ListSkeleton, StatsSkeleton } from "@/components/ui/loading";
import { Menu, MenuItem, MenuLabel, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { Fab, StickyActions } from "@/components/ui/page-actions";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { Progress } from "@/components/ui/progress";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import { ReasonButton } from "@/components/ui/reason-button";
import { SaveStatus } from "@/components/ui/save-status";
import { FilterSheet } from "@/components/ui/sheet";
import { SplitPane } from "@/components/ui/split-pane";
import { Stat, StatGrid } from "@/components/ui/stat";
import { CountBadge, InlineWarning, STATUSES, StatusBadge, Tag } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Term } from "@/components/ui/term";
import { NameText, ShiftSummary } from "@/components/ui/text";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip } from "@/components/ui/tooltip";
import { WeekdayPicker } from "@/components/ui/weekday-picker";
import { useDraft } from "@/lib/drafts";
import { formatDate, formatDateRange, formatRelative, formatTimeRange } from "@/lib/format";
import { useSwipe } from "@/lib/gestures";
import { useOptimisticMutation } from "@/lib/mutations";
import { Textarea } from "@/components/ui/textarea";

const SECTIONS = ["overlays", "navigation", "forms", "lists", "feedback", "phone"] as const;

export function ComponentsPage() {
  const [tab, setTab] = usePageTab(SECTIONS, "overlays");
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  return (
    <div className="space-y-6" data-gallery>
      <PageHeader
        title="Components"
        description={
          <>
            Every shared part of Roster in its states. Build screens from these. Back to <Link to="/system" className="underline underline-offset-4">System health</Link>.
          </>
        }
        actions={
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={dark}
              aria-label="Dark mode preview"
              onCheckedChange={(v) => {
                setDark(v);
                document.documentElement.classList.toggle("dark", v);
              }}
            />
            Dark mode preview
          </label>
        }
      />
      <PageTabs
        label="Component groups"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "overlays", label: "Dialogs and menus" },
          { value: "navigation", label: "Tabs and toggles" },
          { value: "forms", label: "Fields" },
          { value: "lists", label: "Tables and lists" },
          { value: "feedback", label: "Status and feedback" },
          { value: "phone", label: "Phone parts" },
        ]}
      >
        <TabsContent value="overlays" className="space-y-6" data-section="overlays">
          <Overlays />
        </TabsContent>
        <TabsContent value="navigation" className="space-y-6" data-section="navigation">
          <Navigation />
        </TabsContent>
        <TabsContent value="forms" className="space-y-6" data-section="forms">
          <Forms />
        </TabsContent>
        <TabsContent value="lists" className="space-y-6" data-section="lists">
          <Lists />
        </TabsContent>
        <TabsContent value="feedback" className="space-y-6" data-section="feedback">
          <Feedback />
        </TabsContent>
        <TabsContent value="phone" className="space-y-6" data-section="phone">
          <Phone />
        </TabsContent>
      </PageTabs>
    </div>
  );
}

function Demo({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <CardContent className="flex flex-wrap items-start gap-3">{children}</CardContent>
    </Card>
  );
}

function Overlays() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const confirm = useConfirm();
  const toast = useToast();
  const ctx = useContextMenu();
  return (
    <>
      <Demo title="Dialog" description="Type something, then tap outside or press Esc: it asks before discarding. Save stays pinned while the fields scroll. Ctrl or Cmd + Enter saves.">
        <Button onClick={() => setOpen(true)}>Open a long form</Button>
        <Button
          variant="outline"
          onClick={async () => {
            if (await confirm({ title: "Delete this shift?", description: "Sam won't see it on their schedule any more.", confirmLabel: "Delete shift", destructive: true }))
              toast("Shift deleted", { action: { label: "Undo", onClick: () => toast("Shift restored") } });
          }}
        >
          Confirm a delete
        </Button>
        <Dialog open={open} onOpenChange={setOpen} aria-labelledby="demo-dialog-title" fullScreenOnPhone>
          <DialogHeader>
            <DialogTitle id="demo-dialog-title">New shift</DialogTitle>
            <DialogDescription>A one-off shift, not from a regular schedule.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setOpen(false);
              toast("Shift added");
            }}
          >
            <Field label="Scribe name">
              <NameInput value={name} onValueChange={setName} />
            </Field>
            <Field label="Date">
              <DateField value={date} onValueChange={setDate} />
            </Field>
            {Array.from({ length: 8 }, (_, i) => (
              <Field key={i} label={`Extra field ${i + 1}`} optional>
                <input className="border-input h-9 rounded-md border px-3 text-sm pointer-coarse:h-11" />
              </Field>
            ))}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        </Dialog>
      </Demo>
      <Demo title="Menu" description="Secondary row actions. Arrows move, Enter runs, Esc closes. Long-press or right-click the box to open the same menu where you hold.">
        <Menu label="Actions for Sam Rivera">
          <MenuLabel>Sam Rivera</MenuLabel>
          <MenuItem icon={Pencil} onSelect={() => toast("Edit")} shortcut="E">
            Edit
          </MenuItem>
          <MenuItem icon={Copy} onSelect={() => toast("Copied")}>
            Copy
          </MenuItem>
          <MenuItem disabled onSelect={() => {}}>
            Swap (no one free)
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Trash2} destructive onSelect={() => toast("Removed", "warning")}>
            Remove
          </MenuItem>
        </Menu>
        <Menu label="Add" trigger={<>Add…</>} placement="bottom-start">
          <MenuItem icon={CalendarPlus} onSelect={() => toast("Shift")}>
            Shift
          </MenuItem>
          <MenuItem icon={UserRound} onSelect={() => toast("Scribe")}>
            Scribe
          </MenuItem>
        </Menu>
        <div {...ctx.handlers} className="text-muted-foreground grid h-16 w-56 place-items-center rounded-md border border-dashed text-sm select-none">
          Long-press or right-click here
        </div>
        <Menu ref={ctx.ref} label="Shift quick actions" trigger={null}>
          <MenuItem onSelect={() => toast("Assign")}>Assign</MenuItem>
          <MenuItem onSelect={() => toast("Open")}>Open</MenuItem>
          <MenuItem destructive onSelect={() => toast("Cancel")}>
            Cancel shift
          </MenuItem>
        </Menu>
      </Demo>
      <Demo title="Tooltip" description="Hover, keyboard focus, or tap and hold on a phone. Old title= hints use the same tooltip.">
        <Tooltip content="Copy this week to the next">
          <Button size="icon" variant="outline" aria-label="Copy week">
            <Copy />
          </Button>
        </Tooltip>
        <Button variant="outline" title="An old-style title hint, upgraded">
          Hover me
        </Button>
        <p className="text-sm">
          Glossary terms: <Term>LDA</Term>, <Term>Standby</Term>, <Term>Fair First Claim</Term>.
        </p>
      </Demo>
    </>
  );
}

function Navigation() {
  const [t1, setT1] = useState("pending");
  const [view, setView] = useState("week");
  const [filter, setFilter] = useState("all");
  const [pill, setPill] = useState("open");
  return (
    <>
      <Demo title="Tabs: page sections (underline)" description="Too many for the screen? The row scrolls, fades at the edge, and keeps the active tab in view.">
        <Tabs value={t1} onValueChange={setT1} className="w-full max-w-md">
          <TabsList aria-label="Example sections">
            {["Pending", "Approved", "Declined", "Cancelled", "Retention", "Access review", "Handover"].map((l) => (
              <TabsTrigger key={l} value={l.toLowerCase()}>
                {l}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={t1} className="text-muted-foreground text-sm">
            Showing {t1}.
          </TabsContent>
        </Tabs>
      </Demo>
      <Demo title="Segmented: view switches">
        <ToggleGroup aria-label="View">
          {["Day", "Week", "List"].map((v) => (
            <ToggleGroupItem key={v} pressed={view === v.toLowerCase()} onClick={() => setView(v.toLowerCase())}>
              {v}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Tabs value={view} onValueChange={setView}>
          <TabsList variant="segmented" aria-label="View as tabs">
            {["Day", "Week", "List"].map((v) => (
              <TabsTrigger key={v} value={v.toLowerCase()}>
                {v}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </Demo>
      <Demo title="Pills: filters">
        <ToggleGroup variant="pills" aria-label="Show">
          {["All", "Open", "Mine"].map((v) => (
            <ToggleGroupItem key={v} pressed={filter === v.toLowerCase()} onClick={() => setFilter(v.toLowerCase())}>
              {v}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Tabs value={pill} onValueChange={setPill}>
          <TabsList variant="pills" aria-label="Status filter">
            {["Open", "Waiting", "Done"].map((v) => (
              <TabsTrigger key={v} value={v.toLowerCase()}>
                {v}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </Demo>
    </>
  );
}

const SCRIBES = ["Sam Rivera", "Alex Chen", "Drew Nguyen", "Taylor Kim", "Jordan Lee", "Casey Morgan", "Riley Brooks", "Morgan Diaz", "Jamie Patel", "Avery Johnson", "Quinn Rodriguez", "Skyler Thompson"].map((n, i) => ({
  value: `s${i}`,
  label: n,
  detail: ["Central Hospital ED", "North Clinic", "Westside Urgent Care"][i % 3],
}));

function Forms() {
  const [scribe, setScribe] = useState("");
  const [short, setShort] = useState("a");
  const [date, setDate] = useState("");
  const [hours, setHours] = useState<number | "">(24);
  const [bonus, setBonus] = useState<number | "">("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState([1, 2, 3, 4, 5]);
  const [q, setQ] = useState("");
  const [title, setTitle] = useState("");
  const [notice, setNotice] = useState("");
  const draft = useDraft("gallery:notice", notice);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <>
      <Demo title="Field" description="Label, then the control, the error under it, and the hint. Only optional fields are marked.">
        <form
          className="grid w-full max-w-form gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const next: Record<string, string> = {};
            if (!phone) next.phone = "Add a phone number so the scribe can be reached about shifts.";
            if (!email) next.email = "Add a work email.";
            setErrors(next);
            if (Object.keys(next).length) focusFirstError(e.currentTarget);
          }}
        >
          <Field label="Phone" error={errors.phone} hint="US numbers are formatted when you leave the field.">
            <PhoneInput value={phone} onValueChange={setPhone} />
          </Field>
          <Field label="Work email" error={errors.email}>
            <EmailInput value={email} onValueChange={setEmail} />
          </Field>
          <Field label="Re-announce after" hint="Example: 24 for once a day.">
            <NumberField value={hours} onValueChange={setHours} unit="h" min={1} max={168} />
          </Field>
          <Field label="Bonus" optional>
            <NumberField value={bonus} onValueChange={setBonus} unit="$" min={0} step={5} />
          </Field>
          <div>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Demo>
      <Demo title="Pickers" description="Over 8 options: type to search. 8 or fewer: the phone's own picker.">
        <div className="grid w-full max-w-form gap-4">
          <Field label="Scribe">
            <Combobox value={scribe} onValueChange={setScribe} options={SCRIBES} placeholder="Choose a scribe" allowClear />
          </Field>
          <Field label="Fill mode">
            <Combobox
              value={short}
              onValueChange={setShort}
              options={[
                { value: "a", label: "Scribes ask: You choose from the scribes who ask." },
                { value: "b", label: "First to claim: The first eligible scribe to claim it gets it." },
              ]}
            />
          </Field>
          <Field label="Date">
            <DateField value={date} onValueChange={setDate} />
          </Field>
          <Field label="Days">
            <WeekdayPicker value={days} onValueChange={setDays} />
          </Field>
          <SearchField value={q} onValueChange={setQ} placeholder="Search name, email or phone" />
          <p className="text-muted-foreground text-sm">Search: “{q}”</p>
        </div>
      </Demo>
      <Demo title="Buttons that explain" description="Instead of a faded button, it says what's missing when pressed.">
        <div className="grid w-full max-w-form gap-2">
          <Field label="Task">
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="border-input h-9 rounded-md border px-3 text-sm pointer-coarse:h-11" />
          </Field>
          <ReasonButton missing={title.trim() ? null : "Add a title first."} onClick={() => setTitle("")}>
            Add task
          </ReasonButton>
        </div>
      </Demo>
      <Demo title="Autosaved draft" description="Long text is kept in this browser until sent. Type, reload the page, and it offers the draft back.">
        <div className="grid w-full max-w-form gap-2">
          {draft.saved && <DraftRestore onRestore={() => (setNotice(draft.saved!), draft.dismiss())} onDiscard={draft.clear} />}
          <Field label="Notice">
            <Textarea value={notice} onChange={(e) => setNotice(e.target.value)} />
          </Field>
        </div>
      </Demo>
    </>
  );
}

interface Row {
  id: string;
  name: string;
  site: string;
  hours: number;
  status: (typeof STATUSES)[number];
}
const ROWS: Row[] = SCRIBES.slice(0, 8).map((s, i) => ({ id: s.value, name: s.label, site: s.detail!, hours: [32, 27, 40, 12, 36, 20, 8, 44][i]!, status: STATUSES[i % STATUSES.length]! }));

function Lists() {
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [state, setState] = useState<"rows" | "loading" | "empty" | "error">("rows");
  const columns: DataColumn<Row>[] = [
    { id: "name", header: "Name", cell: (r) => <NameText className="font-medium">{r.name}</NameText>, sortValue: (r) => r.name },
    { id: "site", header: "Site", cell: (r) => r.site, sortValue: (r) => r.site, priority: 2 },
    { id: "hours", header: "Hours", cell: (r) => `${r.hours}\u00a0h`, sortValue: (r) => r.hours, align: "end", priority: 3 },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <>
      <Demo title="Data table" description="Sort by a column, open a row, or select rows. Columns drop as the table narrows; under 600px rows become cards.">
        <div className="flex w-full flex-wrap gap-2">
          <ToggleGroup variant="pills" aria-label="Table state">
            {(["rows", "loading", "empty", "error"] as const).map((s) => (
              <ToggleGroupItem key={s} pressed={state === s} onClick={() => setState(s)}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button size="sm" variant={sel ? "default" : "outline"} aria-pressed={!!sel} onClick={() => setSel(sel ? null : new Set())}>
            {sel ? `Selecting (${sel.size})` : "Select"}
          </Button>
        </div>
        <div className="w-full">
          <DataTable
            label="Example scribes"
            rows={state === "empty" ? [] : ROWS}
            columns={columns}
            getRowId={(r) => r.id}
            loading={state === "loading"}
            error={state === "error" ? { message: "Couldn't load scribes. Check your connection.", onRetry: () => setState("rows") } : null}
            empty={<EmptyState icon={Inbox} title="No scribes yet" action={<Button variant="outline">Add scribe</Button>}>Add your first scribe, or connect a Google Sheet.</EmptyState>}
            onRowClick={(r) => setOpen(r.id)}
            rowLabel={(r) => `Open ${r.name}`}
            rowHref={(r) => `/scribes/${r.id}`}
            isRowSelected={(r) => r.id === open}
            selection={sel ? { selected: sel, onChange: setSel, label: (r) => `Select ${r.name}` } : undefined}
            defaultSort={{ id: "name", dir: "asc" }}
          />
        </div>
      </Demo>
      <Demo title="Wide table with a pinned first column" description="The first column stays put; shadows show there's more to scroll.">
        <div className="w-full max-w-md">
          <Table pinFirstColumn scrollLabel="Skills by scribe">
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                {["Epic", "Cerner", "Telehealth", "Peds", "Ortho", "Cardio", "Neuro", "OB"].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {ROWS.slice(0, 4).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  {Array.from({ length: 8 }, (_, i) => (
                    <TableCell key={i}>{(i + r.hours) % 3 ? "Yes" : "No"}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Demo>
      <Demo title="Two panes" description="One side panel width (360px), drag the edge or use the arrow keys on it; remembered. Stacks when narrow.">
        <SplitPane id="gallery" sideLabel="Details" side={<div className="rounded-card text-muted-foreground border p-4 text-sm">Side panel</div>} className="w-full">
          <div className="rounded-card text-muted-foreground h-32 border p-4 text-sm">Main content</div>
        </SplitPane>
      </Demo>
      <Demo title="Loading shapes">
        <div className="grid w-full gap-4">
          <ListSkeleton rows={2} className="rounded-card border" />
          <CardsSkeleton cards={2} />
          <StatsSkeleton tiles={3} />
        </div>
      </Demo>
      <Demo title="Empty states" description="Tall for a page, one line inside a card.">
        <div className="grid w-full gap-4">
          <EmptyState icon={Inbox} title="No requests waiting" action={<Button variant="outline">Open the calendar</Button>}>
            New time off and corrections show up here.
          </EmptyState>
          <Card>
            <CardHeader title="Time off" action={<Button size="sm" variant="outline">Add</Button>} />
            <CardContent>
              <EmptyState size="compact" title="No upcoming time off." action={<Button size="sm" variant="link">Request time off</Button>} />
            </CardContent>
          </Card>
          <QueryError onRetry={() => {}} />
        </div>
      </Demo>
    </>
  );
}

function Feedback() {
  const toast = useToast();
  const qc = useQueryClient();
  const demo = useQuery({ queryKey: ["gallery", "switch"], queryFn: () => ({ on: false }), staleTime: Infinity });
  const [fail, setFail] = useState(false);
  const save = useOptimisticMutation({
    mutationFn: async (v: { on: boolean }) => {
      await new Promise((r) => setTimeout(r, 600));
      if (fail) throw new Error("The server didn't answer");
      return v;
    },
    queryKey: ["gallery", "switch"],
    update: (_old: { on: boolean } | undefined, v) => v,
    error: "Couldn't save the switch",
  });
  return (
    <>
      <Demo title="Status, count and tag" description="Statuses carry an icon as well as a color. Counts are round. Tags are outlines.">
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CountBadge count={3} /> <CountBadge count={12} tone="attention" label="12 need you" /> <CountBadge count={140} tone="brand" />
          <Tag>Central Hospital ED</Tag> <Tag>Telehealth</Tag>
          <InlineWarning>Within 24 h</InlineWarning>
          <InlineWarning error>Overlaps another shift</InlineWarning>
        </div>
      </Demo>
      <Demo title="Notices">
        <div className="grid w-full gap-3">
          <Alert variant="setup" action={<Button size="sm" variant="outline">Connect in Settings</Button>}>
            <AlertTitle>Google isn't connected yet</AlertTitle>
            <AlertDescription>Until then, emails open as Gmail drafts for you to send.</AlertDescription>
          </Alert>
          <Alert variant="warning">
            <AlertTitle>No patient information</AlertTitle>
            <AlertDescription>Don't type names, dates of birth or record numbers here.</AlertDescription>
          </Alert>
          <Alert variant="info">
            <AlertDescription>Changes publish when you press Publish.</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <AlertTitle>Couldn't save</AlertTitle>
            <AlertDescription>Check your connection and try again.</AlertDescription>
          </Alert>
        </div>
      </Demo>
      <Demo title="Toasts" description="With an action, four tones, and they wait while your pointer or finger is on them.">
        <Button variant="outline" onClick={() => toast("Time off requested", { action: { label: "View request", onClick: () => {} } })}>
          Success with View
        </Button>
        <Button variant="outline" onClick={() => toast("Shift moved to Fri", { tone: "info", action: { label: "Undo", onClick: () => toast("Moved back") } })}>
          Info with Undo
        </Button>
        <Button variant="outline" onClick={() => toast("Sam is close to 40 hours this week", "warning")}>
          Warning
        </Button>
        <Button variant="outline" onClick={() => toast("Couldn't save the shift. Check your connection.", { tone: "error", action: { label: "Retry", onClick: () => {} } })}>
          Error with Retry
        </Button>
      </Demo>
      <Demo title="Instant switches" description="The switch moves at once; Saved appears beside it. Turn on Fail to see it roll back with Retry.">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={!!demo.data?.on} onCheckedChange={(on) => save.mutate({ on })} aria-label="Morning email" />
          Morning email
          <SaveStatus status={save.status} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={fail} onChange={(e) => setFail(e.target.checked)} /> Fail the next save
        </label>
        <Button size="sm" variant="ghost" onClick={() => qc.setQueryData(["gallery", "switch"], { on: false })}>
          Reset
        </Button>
      </Demo>
      <Demo title="Stats and progress">
        <StatGrid className="w-full">
          <Stat label="Fill rate" value="94" unit="%" change={{ value: "+3 points", direction: "up", good: true }} to="/metrics" />
          <Stat label="Unfilled shifts" value={2} change={{ value: "1 more than last week", direction: "up", good: false }} />
          <Stat label="Hours this week" value="27" unit="h" hint="40 h before overtime" />
        </StatGrid>
        <div className="grid w-full max-w-form gap-3">
          <Progress label="Hours this week" value={27} max={40} showValue="27 of 40 h" />
          <Progress label="Onboarding" value={5} max={6} tone="success" showValue />
          <Progress aria-label="Near overtime" value={38} max={40} tone="warning" />
        </div>
      </Demo>
      <Demo title="Text" description="Shifts read as when, who and where. Names wrap to two lines instead of being cut off.">
        <ShiftSummary date={formatDate("2026-12-18")} time={formatTimeRange("2026-12-18T13:00:00Z", "2026-12-18T22:00:00Z", "America/New_York")} who="Dr. Jordan Patel" where="Central Hospital Emergency Department, North Tower" />
        <div className="w-40 rounded-md border p-2 text-sm">
          <NameText className="font-medium">Dr. Alexandra Montgomery-Fitzgerald</NameText>
        </div>
        <ul className="text-muted-foreground text-sm">
          <li>{formatDate("2026-12-17")}</li>
          <li>{formatDateRange("2026-12-14", "2026-12-20")}</li>
          <li>{formatTimeRange("2026-12-18T13:30:00Z", "2026-12-18T22:00:00Z", "America/New_York", { compact: true })} (chips)</li>
          <li>{formatRelative(new Date(Date.now() - 5 * 60_000).toISOString())}</li>
        </ul>
      </Demo>
    </>
  );
}

function Phone() {
  const toast = useToast();
  const [day, setDay] = useState(0);
  const swipe = useSwipe({ onLeft: () => setDay((d) => d + 1), onRight: () => setDay((d) => d - 1) });
  const [site, setSite] = useState("");
  const [draftSite, setDraftSite] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Demo title="Filter sheet" description="All filters in one sheet with Apply and Clear; the chosen ones show as chips.">
        <FilterSheet
          chips={site ? [{ key: "site", label: SCRIBES.find((s) => s.detail === site)?.detail ?? site, onRemove: () => setSite("") }] : []}
          onOpen={() => setDraftSite(site)}
          onApply={() => setSite(draftSite)}
          onClear={() => setSite("")}
        >
          <Field label="Site">
            <Combobox
              value={draftSite}
              onValueChange={setDraftSite}
              allowClear
              placeholder="Any site"
              options={["Central Hospital ED", "North Clinic", "Westside Urgent Care"].map((s) => ({ value: s, label: s }))}
            />
          </Field>
        </FilterSheet>
      </Demo>
      <Demo title="Swipe and pull" description="On a phone: swipe the box left or right to change day; pull down at the top to refresh.">
        <PullToRefresh onRefresh={() => new Promise((r) => setTimeout(r, 800)).then(() => toast("Refreshed"))} className="w-full">
          <div {...swipe} className="grid h-24 w-full place-items-center rounded-md border text-sm select-none">
            Day {day >= 0 ? `+${day}` : day}
          </div>
        </PullToRefresh>
      </Demo>
      <Demo title="Sticky actions and the Add button" description="On phones the main actions stay above the tab bar, and a round Add button sits bottom right.">
        <div className="w-full">
          <div className="text-muted-foreground h-24 text-sm">A long page…</div>
          <StickyActions>
            <Button variant="outline">Cancel</Button>
            <Button>Save</Button>
          </StickyActions>
        </div>
        <Button variant="outline" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Show"} the Add button
        </Button>
        {open && <Fab label="Add shift" onClick={() => toast("Add shift")} />}
      </Demo>
      <Card>
        <CardHeader>
          <CardTitle>Card header</CardTitle>
          <CardDescription>Title, description and an action slot that drops below on narrow cards.</CardDescription>
          <CardAction>
            <Menu label="Card actions">
              <MenuItem onSelect={() => {}}>Rename</MenuItem>
            </Menu>
          </CardAction>
        </CardHeader>
      </Card>
    </>
  );
}
