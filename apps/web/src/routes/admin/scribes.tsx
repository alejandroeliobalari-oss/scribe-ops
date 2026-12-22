/**
 * Scribe directory for managers (docs/adr/0023). UI round 3, W6:
 * - The table keeps name, Division and LDA at every width and drops personal email first (PPL2);
 *   statuses get their own column (PPL3); every column sorts (DIR7); initials avatars (DIR6).
 * - Checkboxes without a Select mode, with a bar of actions once any are ticked (PPL4).
 * - Phone, Last Day Available and Division change in place (PPL5).
 * - Add a scribe asks for two fields and warns about duplicates as you type (PPL6, PPL7).
 * - Quick filters (DIR3) and saved views (PPL8), kept on this device.
 * - On phones a row opens the profile page (DIR2) and has call and text buttons (DIR5); below
 *   1024px the editor opens as a dialog instead of below the table.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, UserPlus, Users } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { canSetScribeDivision, type DirectoryScribe } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Menu, MenuItem } from "@/components/ui/menu";
import { FilterSheet } from "@/components/ui/sheet";
import { SplitPane } from "@/components/ui/split-pane";
import { Tag } from "@/components/ui/status-badge";
import { NameText } from "@/components/ui/text";
import { get, patch } from "@/lib/api";
import { useMe, useCan } from "@/lib/auth";
import { navigateWithTransition } from "@/lib/view-transition";
import { liveKey } from "@/lib/live";
import { useUrlSelection } from "@/features/admin-tools/use-url-selection";
import { LdaBadge } from "@/features/directory/lda";
import { ContactButtons, FilterChip, InlineEdit, SavedViewsBar, SiteChips, useIsPhone, useIsWide, useSavedViews, type SavedView } from "@/features/directory/people-ui";
import { ExportColumnsButton } from "@/features/directory/export-columns";
import { AddScribeDialog, ScribeEditor, type EditorSection } from "@/features/directory/scribe-editor";
import { NewHireDialog } from "@/features/onboarding/new-hire-dialog";
import { SearchInput, daysUntil, errorMessage, todayLocal, useSites } from "@/features/directory/shared";
import { NotInSheetBadge, SheetButton, useSheetFlags } from "@/features/sheets/shared";
import { useDivisions } from "@/features/team/team-settings";
import { useCanEditScribe, useChangeRequests } from "@/features/scribe-profiles/api";
import { BulkBar } from "@/features/talent/bulk-bar";
import { FloatBadge, useScribeCoverage } from "@/features/open-shifts/shift-tools";
import { Peek } from "@/features/ease/peek-card";
import { useWords } from "@/lib/words";

type Quick = "probation" | "training" | "noLda" | "noPhone" | "leaving60" | "inactive";
interface Filters {
  /** "all", "mine" (my divisions), "none" (no division) or a division id. */
  division: string;
  /** "" or a site id (Site Training). */
  site: string;
  quick: Quick[];
}
const QUICK: { key: Quick; label: string }[] = [
  { key: "probation", label: "Probation" },
  { key: "training", label: "In training" },
  { key: "noLda", label: "No LDA set" },
  { key: "noPhone", label: "Missing phone" },
  { key: "inactive", label: "Show inactive" },
];
const NO_FILTERS: Filters = { division: "all", site: "", quick: [] };

export function ScribesPage() {
  const w = useWords();
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const sites = useSites();
  const notInSheet = useSheetFlags("scribes");
  const divisions = useDivisions();
  const inbox = useChangeRequests("inbox");
  const coverage = useScribeCoverage();
  const floats = useMemo(() => new Set((coverage.data ?? []).filter((x) => x.isFloat).map((x) => x.id)), [coverage.data]);
  const me = useMe();
  const canAdd = useCan("edit_directory");
  const canEditScribe = useCanEditScribe();
  const canSetDivision = canSetScribeDivision(me.role);
  const isPhone = useIsPhone();
  const isWide = useIsWide();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();

  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Filters>(() => ({ ...NO_FILTERS, division: params.get("division") ?? "all", site: params.get("site") ?? "" }));
  const [draft, setDraft] = useState<Filters>(filters);
  const [editing, setEditing] = useState<string | null>(null);
  // DIR9: "Complete profile" links open the editor at the section that holds the missing field.
  const [section] = useState(() => (["details", "work", "training", "flags"].includes(params.get("section") ?? "") ? (params.get("section") as EditorSection) : undefined));
  const [adding, setAdding] = useState(false);
  // ONB3: the one-step new hire form (docs/adr/0042).
  const [hiring, setHiring] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  useUrlSelection((id) => setEditing(id));

  const mine = !!me.divisionIds?.length;
  const saved = useSavedViews<Filters>("scribes", [
    ...(mine ? [{ id: "mine", name: "My divisions", filters: { ...NO_FILTERS, division: "mine" } }] : []),
    { id: "leaving", name: "Leaving in 60 days", filters: { ...NO_FILTERS, quick: ["leaving60"] } },
  ] satisfies SavedView<Filters>[]);

  const divisionName = useMemo(() => new Map((divisions.data ?? []).map((d) => [d.id, d.name])), [divisions.data]);
  const siteName = useMemo(() => new Map((sites.data ?? []).map((s) => [s.id, s.name])), [sites.data]);
  const today = todayLocal();
  const inTraining = (s: DirectoryScribe) => !!s.soloFrom && s.soloFrom > today;
  const divisionsOf = (s: DirectoryScribe) => s.divisionIds.map((d) => divisionName.get(d) ?? "…").sort();
  const sitesOf = (s: DirectoryScribe) => s.siteIds.map((id) => siteName.get(id)).filter((n): n is string => !!n);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const myDivs = new Set(me.divisionIds ?? []);
    const has = (k: Quick) => filters.quick.includes(k);
    return (scribes.data ?? []).filter((s) => {
      if (!has("inactive") && !s.active) return false;
      const d = filters.division;
      if (d !== "all" && !(d === "mine" ? s.divisionIds.some((x) => myDivs.has(x)) : d === "none" ? !s.divisionIds.length : s.divisionIds.includes(d))) return false;
      if (filters.site && !s.siteIds.includes(filters.site)) return false;
      if (has("probation") && !s.onProbation) return false;
      if (has("training") && !inTraining(s)) return false;
      if (has("noLda") && s.lastDayAvailable) return false;
      if (has("noPhone") && s.phone) return false;
      if (has("leaving60") && !(s.lastDayAvailable && daysUntil(s.lastDayAvailable) >= 0 && daysUntil(s.lastDayAvailable) <= 60)) return false;
      return !needle || [s.name, s.workEmail, s.personalEmail ?? "", s.phone ?? ""].some((v) => v.toLowerCase().includes(needle));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scribes.data, q, filters, me.divisionIds, today]);
  const selected = editing ? scribes.data?.find((s) => s.id === editing) : undefined;

  /** PPL5: change one field from the table. */
  const quickSave = async (s: DirectoryScribe, body: Partial<DirectoryScribe>, what: string) => {
    try {
      await patch(`/api/directory/scribes/${s.id}`, body);
      await qc.invalidateQueries({ queryKey: liveKey("scribe") });
      toast(`${s.name}: ${what} saved.`);
    } catch (e) {
      toast(errorMessage(e));
      throw e;
    }
  };

  const columns: DataColumn<DirectoryScribe>[] = [
    {
      id: "name",
      header: "Name",
      sortValue: (s) => s.name,
      cell: (s) => (
        <span className="flex min-w-0 items-center gap-stack">
          <ScribeAvatar name={s.name} photoUrl={null} size="sm" />
          <span className="grid min-w-0 gap-0.5">
            <Peek kind="scribe" id={s.id} name={s.name}>
              <NameText className="font-medium">{s.name}</NameText>
            </Peek>
            <span className="text-muted-foreground truncate text-xs" title={s.workEmail}>
              {s.workEmail}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      className: "w-px",
      sortValue: (s) => [!s.active && "inactive", s.onProbation && "probation", inTraining(s) && "training"].filter(Boolean).join(" ") || null,
      cell: (s) => {
        const tags = [
          !s.active && <Badge key="i" variant="cancelled">Inactive</Badge>,
          s.onProbation && <Badge key="p" variant="attention">Probation</Badge>,
          inTraining(s) && <Badge key="t" variant="info">In training</Badge>,
          floats.has(s.id) && <FloatBadge key="f" isFloat />,
          notInSheet.data?.has(s.id) && <NotInSheetBadge key="n" />,
        ].filter(Boolean);
        return tags.length ? <span className="flex flex-wrap gap-1">{tags}</span> : null;
      },
    },
    {
      id: "division",
      header: "Division",
      sortValue: (s) => divisionsOf(s).join(", "),
      cell: (s) => {
        const names = divisionsOf(s);
        const display = names.length ? names.join(", ") : <span className="text-muted-foreground">None</span>;
        // One division at most can change in place; several need the editor.
        return (
          <InlineEdit
            label={`Division for ${s.name}`}
            type="select"
            value={s.divisionIds[0] ?? ""}
            disabled={!canSetDivision || s.divisionIds.length > 1}
            options={[{ value: "", label: "No division" }, ...(divisions.data ?? []).map((d) => ({ value: d.id, label: d.name }))]}
            display={display}
            onSave={(v) => quickSave(s, { divisionIds: v ? [v] : [] }, "division")}
          />
        );
      },
    },
    {
      id: "lda",
      header: "LDA",
      className: "whitespace-nowrap",
      cardLabel: "Last day available",
      sortValue: (s) => s.lastDayAvailable,
      cell: (s) => (
        <InlineEdit
          label={`Last day available for ${s.name}`}
          type="date"
          value={s.lastDayAvailable ?? ""}
          disabled={!canEditScribe(s.divisionIds)}
          display={s.lastDayAvailable ? <LdaBadge lastDayAvailable={s.lastDayAvailable} /> : <span className="text-muted-foreground">None set</span>}
          onSave={(v) => quickSave(s, { lastDayAvailable: v || null }, "Last day available")}
        />
      ),
    },
    {
      id: "phone",
      header: "Phone",
      priority: 3,
      sortValue: (s) => s.phone,
      cell: (s) => (
        <span className="flex flex-wrap items-center gap-stack">
          <InlineEdit
            label={`Phone for ${s.name}`}
            type="tel"
            value={s.phone ?? ""}
            disabled={!canEditScribe(s.divisionIds)}
            display={s.phone ? <span className="whitespace-nowrap">{s.phone}</span> : <span className="text-warning-foreground">Missing</span>}
            onSave={(v) => quickSave(s, { phone: v || null }, "phone")}
          />
          {isPhone && <ContactButtons phone={s.phone} name={s.name} />}
        </span>
      ),
    },
    {
      id: "sites",
      header: "Site training",
      priority: 2,
      sortValue: (s) => sitesOf(s).join(", "),
      cell: (s) => <SiteChips names={sitesOf(s)} />,
    },
    {
      id: "languages",
      header: "Languages",
      priority: 4,
      cardLabel: false,
      sortValue: (s) => s.languages.join(", "),
      cell: (s) => (s.languages.length ? <span className="flex flex-wrap gap-1">{s.languages.map((l) => <Tag key={l}>{l}</Tag>)}</span> : null),
    },
    {
      id: "personalEmail",
      header: "Personal email",
      priority: 4,
      cardLabel: false,
      sortValue: (s) => s.personalEmail,
      cell: (s) => (s.personalEmail ? <span className="break-all">{s.personalEmail}</span> : <span className="text-warning-foreground">Missing</span>),
    },
  ];

  const chips = [
    ...(filters.division !== "all"
      ? [{ key: "division", label: filters.division === "mine" ? "My divisions" : filters.division === "none" ? "No division" : (divisionName.get(filters.division) ?? "Division"), onRemove: () => setFilters({ ...filters, division: "all" }) }]
      : []),
    ...(filters.site ? [{ key: "site", label: siteName.get(filters.site) ?? "Site", onRemove: () => setFilters({ ...filters, site: "" }) }] : []),
  ];
  const toggleQuick = (k: Quick) => setFilters((f) => ({ ...f, quick: f.quick.includes(k) ? f.quick.filter((x) => x !== k) : [...f.quick, k] }));
  const anyFilter = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  // Narrow phones open the scribe's page (with a cross-fade, MOT2); tablets and up edit beside the list (TAB3).
  const open = (s: DirectoryScribe) => (!isWide ? navigateWithTransition(navigate, `/scribes/${s.id}`) : setEditing(s.id));
  const editor = selected && (
    <ScribeEditor key={selected.id} scribe={selected} divisions={divisions.data} variant={isWide ? "panel" : "dialog"} section={section} onDone={() => setEditing(null)} />
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={w.Workers}
        description={
          canAdd
            ? `Find and edit ${w.workers}: contact details, last day available (LDA) and site training.`
            : `Edit the ${w.workers} in your ${w.divisions}. For anyone else, make the edit and Roster sends it to their ${w.words.roles.chief_scribe}.`
        }
        actions={
          <div className="flex flex-wrap gap-stack">
            <ExportColumnsButton
              page="scribes"
              title={w.Workers}
              rows={rows}
              columns={[
                { id: "name", label: "Name", value: (s) => s.name },
                { id: "workEmail", label: "Work email", value: (s) => s.workEmail },
                { id: "personalEmail", label: "Personal email", value: (s) => s.personalEmail, defaultOn: false },
                { id: "phone", label: "Phone", value: (s) => s.phone },
                { id: "divisions", label: "Divisions", value: (s) => divisionsOf(s).join(", ") },
                { id: "sites", label: "Site training", value: (s) => sitesOf(s).join(", ") },
                { id: "lda", label: "Last day available", value: (s) => s.lastDayAvailable },
                { id: "start", label: "Start date", value: (s) => s.startDate, defaultOn: false },
                { id: "solo", label: "Solo from", value: (s) => s.soloFrom, defaultOn: false },
                { id: "languages", label: "Languages", value: (s) => s.languages.join(", "), defaultOn: false },
                { id: "probation", label: "On probation", value: (s) => (s.onProbation ? "Yes" : "No"), defaultOn: false },
                { id: "active", label: "Active", value: (s) => (s.active ? "Yes" : "No"), defaultOn: false },
              ]}
            />
            {canAdd && <SheetButton />}
            {/* Critique R4: one way in to adding someone, with the two kinds of add as choices. */}
            {canAdd && (
              <Menu
                label={`Add ${w.worker}`}
                triggerClassName="bg-primary text-primary-foreground hover:bg-primary-hover aria-expanded:bg-primary-hover border-transparent"
                trigger={
                  <>
                    <Plus className="size-4" aria-hidden /> Add {w.worker} <ChevronDown className="size-4" aria-hidden />
                  </>
                }
              >
                <MenuItem icon={UserPlus} onSelect={() => setHiring(true)}>
                  New hire: details, invite and onboarding in one step
                </MenuItem>
                <MenuItem icon={Plus} onSelect={() => setAdding(true)}>
                  Someone already working: just their details
                </MenuItem>
              </Menu>
            )}
          </div>
        }
      />
      {!!inbox.data?.length && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-stack">
            <span>{inbox.data.length === 1 ? "1 profile change is" : `${inbox.data.length} profile changes are`} waiting for you.</span>
            <Button size="sm" variant="outline" asChild>
              <Link to="/change-requests">Open profile changes</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-stack">
        <div className="flex flex-wrap items-center gap-stack">
          <SearchInput value={q} onChange={setQ} placeholder="Search name, email or phone" />
          <FilterSheet chips={chips} onOpen={() => setDraft(filters)} onApply={() => setFilters(draft)} onClear={() => setFilters({ ...filters, division: "all", site: "" })}>
            <Field label="Division">
              <NativeSelect value={draft.division} onChange={(e) => setDraft({ ...draft, division: e.target.value })}>
                <option value="all">All divisions</option>
                {mine && <option value="mine">My divisions</option>}
                {(divisions.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
                <option value="none">No division</option>
              </NativeSelect>
            </Field>
            <Field label="Trained at">
              <NativeSelect value={draft.site} onChange={(e) => setDraft({ ...draft, site: e.target.value })}>
                <option value="">Any site</option>
                {(sites.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </FilterSheet>
          {scribes.data && (
            <span className="text-muted-foreground ml-auto text-xs tabular-nums" aria-live="polite">
              {rows.length} of {scribes.data.length} scribes
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick filters">
          {QUICK.map((f) => (
            <FilterChip key={f.key} on={filters.quick.includes(f.key)} onToggle={() => toggleQuick(f.key)}>
              {f.label}
            </FilterChip>
          ))}
        </div>
        <SavedViewsBar
          views={saved.views}
          current={filters}
          canSave={anyFilter}
          onApply={(f) => setFilters(JSON.stringify(f) === JSON.stringify(filters) ? NO_FILTERS : f)}
          onSave={(name) => (saved.save(name, filters), toast(`View “${name}” saved on this device.`))}
          onRemove={saved.remove}
        />
      </div>

      {ticked.size > 0 && <BulkBar ids={[...ticked]} divisions={divisions.data ?? []} onClear={() => setTicked(new Set())} />}

      <SplitPane id="scribes" side={editor} sideLabel={selected ? `Edit ${selected.name}` : "Scribe editor"} showSide={isWide && !!selected} stackBelow={0} maxShare={0.5}>
        <Card className="py-0">
          <CardContent className="px-0">
            <DataTable
              label={w.Workers}
              rows={rows}
              getRowId={(s) => s.id}
              loading={scribes.isPending}
              error={scribes.isError ? { message: errorMessage(scribes.error), onRetry: () => scribes.refetch() } : null}
              empty={
                q || anyFilter ? (
                  <EmptyState
                    title={q ? `No scribes match “${q.trim()}”` : "No scribes match these filters"}
                    action={
                      <Button variant="outline" onClick={() => (setQ(""), setFilters(NO_FILTERS))}>
                        Clear search and filters
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState icon={Users} title="No scribes yet" action={<SetupLink step="people" />}>
                    Add your first scribe, or connect a Google Sheet that lists them.
                  </EmptyState>
                )
              }
              onRowClick={open}
              rowLabel={(s) => (!isWide ? `Open ${s.name}` : `Edit ${s.name}`)}
              rowHref={(s) => `/scribes/${s.id}`}
              isRowSelected={(s) => selected?.id === s.id}
              selection={{ selected: ticked, onChange: setTicked, label: (s) => `Select ${s.name}`, always: true }}
              defaultSort={{ id: "name", dir: "asc" }}
              cardRow={{
                avatar: (s) => <ScribeAvatar name={s.name} photoUrl={null} size="sm" />,
                title: (s) => <NameText className="truncate font-medium">{s.name}</NameText>,
                line: (s) =>
                  [
                    divisionsOf(s).join(", ") || "No division",
                    !s.active && "Inactive",
                    s.onProbation && "Probation",
                    inTraining(s) && "In training",
                    floats.has(s.id) && "Float",
                  ]
                    .filter(Boolean)
                    .join(" · "),
              }}
              columns={columns}
            />
          </CardContent>
        </Card>
      </SplitPane>

      {!isWide && (
        <Dialog open={!!selected} onOpenChange={(o) => !o && setEditing(null)} fullScreenOnPhone aria-label={selected ? `Edit ${selected.name}` : "Edit scribe"}>
          {editor}
        </Dialog>
      )}
      {canAdd && (
        <>
          <NewHireDialog open={hiring} onOpenChange={setHiring} />
          <AddScribeDialog
            open={adding}
            onOpenChange={setAdding}
            scribes={scribes.data ?? []}
            onAdded={(s) => (!isWide ? navigate(`/scribes/${s.id}`) : setEditing(s.id))}
            onOpenExisting={(id) => (!isWide ? navigate(`/scribes/${id}`) : setEditing(id))}
          />
        </>
      )}
    </div>
  );
}
