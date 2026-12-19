/**
 * Settings (UI round 3, W8). One section per page with a list on the left (SET1), a search box
 * that jumps to a setting (SET2), and one Save bar for the page that tracks unsaved changes and
 * warns before you leave (SET3). Each section's own cards come from their workstreams; this page
 * lays them out:
 * - STG1: the Save bar is the page's one primary button; buttons inside the cards are outlined.
 * - STG2: number, time and date boxes are sized to what they hold, not the card's width.
 * - STG5: group headings inside a card (Escalation, Call-outs…) use the card-heading style.
 * - STG6: settings about you are on the "You" page (the account menu links it).
 * - STG7: Danger zone is its own page at the bottom of the list.
 * - SET8: each page ends with its recent changes from Settings history.
 * Each page shows only to managers with the matching permission (docs/adr/0011).
 */
import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { History, Search } from "lucide-react";
import { useConfirm } from "@/components/confirm";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useCan } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { EmailSettingsSection } from "@/components/email/email-settings";
import { AssistantSettingsCard } from "@/components/assistant/assistant-settings-card";
import { ScheduleSettingsCard } from "@/features/availability/schedule-settings-card";
import { CoverageSettingsCard } from "@/features/open-shifts/coverage-settings-card";
import { ChiefOpsSettingsCard } from "@/features/chief-ops/settings-card";
import { TimeOffRulesCard } from "@/features/availability/time-off-admin";
import { TimeCardRemindersCard, TimeOffPlanningCard } from "@/features/payroll/settings";
import { CalendarSettingsCard } from "@/features/calendar/publish";
import { TeamSettings } from "@/features/team/team-settings";
import { MessagingSettingsCard } from "@/features/notifications/messaging-settings-card";
import { SecuritySettingsSection } from "@/features/platform/security-settings";
import { ReportSettingsCard } from "@/features/reports/report-settings-card";
import { DivisionSettingsCard } from "@/features/admin-tools/division-settings-card";
import { RulesCard } from "@/features/admin-tools/rules-card";
import { AttendanceSettingsSection } from "@/features/attendance/settings-card";
import { PeopleSettingsSection } from "@/features/talent/settings-card";
import { PortalSettingsCard } from "@/features/scribe-portal/settings-card";
import { useSettingsHistory } from "@/features/admin-health/api";
import { formatDateTime } from "@/features/directory/shared";
import { DangerZone } from "@/features/settings/danger-zone";
import { PersonalSettingsPanel } from "@/features/settings/personal";

type Perm = "settings" | "team" | null;
interface SettingsPage {
  id: string;
  label: string;
  description: string;
  perm: Perm;
  /** Settings history areas shown at the bottom (SET8). */
  areas?: string[];
  /** Setting names on this page, for search (SET2). */
  terms: string[];
  render: () => React.ReactNode;
}

const PAGES: SettingsPage[] = [
  {
    id: "you",
    label: "You",
    description: "Settings about you: how Roster looks on this device, your notifications, your Gmail, who covers for you, and where you're signed in.",
    perm: null,
    terms: ["Your Gmail", "Connect Gmail", "Task rules", "Row spacing", "Density", "Compact", "Comfortable", "My notifications", "Your notifications", "Push", "Email me", "Text me", "Quiet hours", "One email a day", "Daily email", "Cover when away", "Your devices", "Sign out"],
    render: () => <PersonalSettingsPanel />,
  },
  {
    id: "team",
    label: "Team",
    description: "Divisions, managers, and the limits and WhatsApp group each division uses.",
    perm: "team",
    areas: ["division"],
    terms: ["Divisions", "Add division", "Managers", "Add manager", "Make Chief Scribe", "Resend invite", "Settings by division", "WhatsApp group"],
    render: () => (
      <>
        <TeamSettings />
        <DivisionSettingsCard />
      </>
    ),
  },
  {
    id: "schedule",
    label: "Schedule",
    description: "Overtime limits, how far ahead scribes see shifts, and travel time between sites.",
    perm: "settings",
    areas: ["schedule"],
    terms: ["Overtime warnings", "Hours per week", "Hours per day", "Publish through", "Travel time between sites", "Calendar"],
    render: () => (
      <>
        <ScheduleSettingsCard />
        <CalendarSettingsCard />
      </>
    ),
  },
  {
    id: "filling",
    label: "Filling shifts",
    description: "How Roster chases open shifts, handles call-outs, keeps bonus shifts fair, and when the on-call chief, risk check and shift confirmations kick in.",
    perm: "settings",
    areas: ["coverage", "chief_ops"],
    terms: ["Escalation", "Re-announce", "Alert the chief", "Call-outs", "Pickup waitlist", "Fair share of first to claim", "Standby list", "Shift swaps", "Morning open-shift email", "Office hours", "On call", "On-call chief", "Tomorrow's risk check", "Shift confirmations", "Confirm shifts"],
    render: () => (
      <>
        <CoverageSettingsCard />
        <ChiefOpsSettingsCard />
      </>
    ),
  },
  {
    id: "time-off",
    label: "Time off",
    description: "When time off is approved at once, pay holidays, attendance points and leaves.",
    perm: "settings",
    areas: ["time_off", "time_cards"],
    terms: ["Time off rules", "Approved at once", "Pay period", "Leaves of absence", "Workday leave steps", "Advance deadline", "Time card reminders"],
    render: () => (
      <>
        <TimeOffRulesCard />
        <TimeOffPlanningCard />
        <TimeCardRemindersCard />
      </>
    ),
  },
  {
    id: "attendance",
    label: "Attendance",
    description: "Clock in and out, attendance points, pay holidays, clock-in types, site locations and scribe requirements.",
    perm: "settings",
    areas: ["attendance"],
    terms: ["Clock in and out", "Early clock-ins", "Attendance points", "Pay holidays", "Late after", "Can clock in early", "Clock-in types", "Workday code", "Site locations", "Scribe requirements", "Probation review", "Onboarding stalled"],
    render: () => <AttendanceSettingsSection />,
  },
  {
    id: "people",
    label: "People",
    description: "Chart quality scores, the hiring planner, trainer sign-off and departed scribes' data.",
    perm: "settings",
    areas: ["people"],
    terms: ["QAA eval scores", "Quality assurance audit", "Hiring planner", "Weeks of training", "Trainer sign-off", "Departed scribes", "Departed scribe data"],
    render: () => <PeopleSettingsSection />,
  },
  {
    id: "email",
    label: "Email and Google",
    description: "Your Google connection, which emails go out on their own, and booking link hours.",
    perm: "settings",
    areas: ["email"],
    terms: ["Google account", "Connect Google", "Automatic emails", "Provider notices", "Shift reminders", "Pickup emails", "Booking links", "Intro meetings", "Meeting length", "Time zone"],
    render: () => <EmailSettingsSection />,
  },
  {
    id: "messaging",
    label: "Notifications and texts",
    description: "Phone notifications, the provider weekly preview, clinic emails, texts and WhatsApp.",
    perm: "settings",
    areas: ["messaging"],
    terms: ["Phone notifications", "Provider weekly preview", "Clinic coverage emails", "Text messages", "WhatsApp Business number"],
    render: () => <MessagingSettingsCard />,
  },
  {
    id: "portal",
    label: "Scribe portal",
    description: "The Sunday schedule email, the monthly pulse, the exit survey and payday.",
    perm: "settings",
    areas: ["portal"],
    terms: ["Sunday schedule email", "Monthly pulse", "Exit survey", "Payday"],
    render: () => <PortalSettingsCard />,
  },
  {
    id: "reports",
    label: "Report emails",
    description: "The Monday briefing, the monthly leadership report and the provider pulse.",
    perm: "settings",
    areas: ["reports"],
    terms: ["Monday briefing", "Monthly leadership report", "Monthly provider pulse", "Scribe intros to providers", "Preview"],
    render: () => <ReportSettingsCard />,
  },
  {
    id: "automation",
    label: "Automation",
    description: "Rules that notify someone or add a task when something happens, and the assistant's last day available (LDA) requests.",
    perm: "settings",
    areas: ["assistant"],
    terms: ["Automation rules", "When this happens", "Ready-made templates", "Assistant", "LDA request schedule"],
    render: () => (
      <>
        <RulesCard />
        <AssistantSettingsCard />
      </>
    ),
  },
  {
    id: "security",
    label: "Security",
    description: "Idle sign-out, error alerts, backups and the activity log export.",
    perm: "settings",
    areas: ["security"],
    terms: ["Idle sign-out", "Sign people out when idle", "Keep records for", "Error alerts", "Backups", "Export the activity log"],
    render: () => <SecuritySettingsSection />,
  },
  {
    id: "danger",
    label: "Danger zone",
    description: "Actions that can't be undone.",
    perm: "team",
    terms: ["Delete a division", "Remove a manager", "Remove access"],
    render: () => <DangerZone />,
  },
];

/** Old links (#people, #schedule…) open the matching page. */
const OLD_HASH: Record<string, string> = { display: "you", people: "people", schedule: "schedule", automation: "automation", security: "security", messaging: "messaging", "scribe-portal": "portal", reports: "reports", assistant: "automation", "time-card-reminders": "time-off" };

export function SettingsPage() {
  const settingsPerm = useCan("settings");
  const teamPerm = useCan("team");
  const pages = PAGES.filter((p) => !p.perm || (p.perm === "settings" ? settingsPerm : teamPerm));
  const [params, setParams] = useSearchParams();
  const hashPage = OLD_HASH[window.location.hash.slice(1)];
  const current = pages.find((p) => p.id === (params.get("page") ?? hashPage)) ?? pages[0]!;
  const root = React.useRef<HTMLDivElement>(null);
  const unsaved = useUnsaved(root, current.id);
  const confirm = useConfirm();
  React.useEffect(() => {
    // A link like /settings?page=time-off#time-card-reminders scrolls to that card once it's there.
    const h = window.location.hash.slice(1);
    if (!h || OLD_HASH[h] === h) return;
    const t = window.setTimeout(() => document.getElementById(decodeURIComponent(h))?.scrollIntoView({ block: "start" }), 300);
    return () => window.clearTimeout(t);
  }, [current.id]);

  const go = async (id: string, term?: string) => {
    if (id !== current.id && unsaved.cards.length && !(await unsaved.confirmLeave(confirm))) return;
    unsaved.clear();
    setParams(id === pages[0]!.id ? {} : { page: id }, { replace: false });
    if (term) requestAnimationFrame(() => setTimeout(() => highlight(root.current, term), 50));
    else window.scrollTo({ top: 0 });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Choose how Roster works for your organization, one section at a time, and set the things that are only about you." />
      <div className="grid items-start gap-group md:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
        <aside className="space-y-3 md:sticky md:top-[calc(var(--view-as-h,0px)+1rem)]">
          <SettingsSearch pages={pages} onPick={go} />
          {/* Phones: a select instead of a long list above the content. */}
          <div className="md:hidden">
            <label htmlFor="settings-section" className="sr-only">
              Settings section
            </label>
            <NativeSelect id="settings-section" className="w-full" value={current.id} onChange={(e) => go(e.target.value)}>
              {pages.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <nav aria-label="Settings sections" className="hidden md:block">
            <ul className="space-y-0.5">
              {pages.map((p) => (
                <li key={p.id} className={cn(p.id === "danger" && "mt-3 border-t pt-3")}>
                  <a
                    href={`/settings${p.id === pages[0]!.id ? "" : `?page=${p.id}`}`}
                    aria-current={p.id === current.id ? "page" : undefined}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      go(p.id);
                    }}
                    className={cn(
                      "rounded-control hover:bg-accent flex min-h-9 items-center px-3 text-sm pointer-coarse:min-h-touch",
                      p.id === current.id && "selected font-medium",
                      p.id === "danger" && "text-destructive",
                    )}
                  >
                    {p.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        <div
          ref={root}
          data-settings-page={current.id}
          className={cn(
            "min-w-0 space-y-4",
            // STG1: the Save bar below is the page's one primary button; card buttons are outlined.
            "[&_[data-slot=card]_[data-slot=button][class~=bg-primary]]:bg-background [&_[data-slot=card]_[data-slot=button][class~=bg-primary]]:text-foreground [&_[data-slot=card]_[data-slot=button][class~=bg-primary]]:border [&_[data-slot=card]_[data-slot=button][class~=bg-primary]:hover]:bg-accent",
            // STG2: boxes sized to what they hold.
            "[&_input[type=number]]:max-w-28 [&_input[type=time]]:max-w-36 [&_input[type=date]]:max-w-44",
            // STG5: group headings inside cards read as headings, not as field labels.
            "[&_[data-slot=card-content]_legend]:text-title-card [&_[data-slot=card-content]_legend]:font-semibold [&_[data-slot=card-content]_fieldset+fieldset]:border-t [&_[data-slot=card-content]_fieldset+fieldset]:pt-4",
          )}
        >
          <div>
            <h2 className="text-title-section font-semibold">{current.label}</h2>
            <p className="text-muted-foreground max-w-reading text-sm">{current.description}</p>
          </div>
          {current.render()}
          {current.areas && settingsPerm && <RecentChanges areas={current.areas} />}
        </div>
      </div>
      <SaveBar unsaved={unsaved} />
    </div>
  );
}

// ---- Search (SET2) ------------------------------------------------------------------------

function SettingsSearch({ pages, onPick }: { pages: SettingsPage[]; onPick: (page: string, term?: string) => void }) {
  const [q, setQ] = React.useState("");
  const id = React.useId();
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? pages.flatMap((p) => [
        ...(p.label.toLowerCase().includes(needle) ? [{ page: p, term: undefined as string | undefined }] : []),
        ...p.terms.filter((t) => t.toLowerCase().includes(needle)).map((t) => ({ page: p, term: t })),
      ]).slice(0, 8)
    : [];
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        Search settings
      </label>
      <div className="border-input bg-background flex h-9 items-center rounded-md border pl-2.5 text-sm pointer-coarse:h-11">
        <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <input
          id={id}
          type="search"
          data-no-dirty
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) {
              onPick(hits[0].page.id, hits[0].term);
              setQ("");
            }
          }}
          placeholder="Search settings"
          className="h-full min-w-0 flex-1 bg-transparent px-2 outline-none"
          aria-controls={needle ? `${id}-results` : undefined}
        />
      </div>
      {needle && (
        <ul id={`${id}-results`} aria-label="Matching settings" className="bg-popover shadow-raised z-command absolute inset-x-0 top-full mt-1 rounded-md border p-1">
          {hits.length === 0 && <li className="text-muted-foreground px-2 py-1.5 text-sm">No setting matches "{q.trim()}".</li>}
          {hits.map((h, i) => (
            <li key={`${h.page.id}-${h.term ?? ""}-${i}`}>
              <button
                type="button"
                onClick={() => (onPick(h.page.id, h.term), setQ(""))}
                className="hover:bg-accent focus-visible:bg-accent flex w-full flex-col items-start rounded-sm px-2 py-1.5 text-left text-sm pointer-coarse:min-h-touch"
              >
                <span>{h.term ?? h.page.label}</span>
                {h.term && <span className="text-muted-foreground text-xs">{h.page.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Scrolls to the first heading or label on the page that names the setting, and marks it briefly. */
function highlight(root: HTMLElement | null, term: string) {
  if (!root) return;
  const t = term.toLowerCase();
  const el = [...root.querySelectorAll<HTMLElement>("h2, h3, legend, label, [data-slot=card-title], button")].find((e) => e.textContent?.trim().toLowerCase().startsWith(t)) ??
    [...root.querySelectorAll<HTMLElement>("h2, h3, legend, label, [data-slot=card-title]")].find((e) => e.textContent?.toLowerCase().includes(t));
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("selected", "rounded-control");
  window.setTimeout(() => el.classList.remove("selected", "rounded-control"), 2400);
  const focusable = el.matches("label") ? (document.getElementById((el as HTMLLabelElement).htmlFor) as HTMLElement | null) : null;
  focusable?.focus({ preventScroll: true });
}

// ---- Unsaved changes (SET3) ------------------------------------------------------------------

const SAVE_TEXT = /^save\b/i;
const cardTitle = (card: Element) => card.querySelector("[data-slot=card-title]")?.textContent?.trim() || "this section";
const saveButtonOf = (card: Element) => [...card.querySelectorAll<HTMLButtonElement>("button")].find((b) => SAVE_TEXT.test(b.textContent?.trim() ?? "") && !b.closest("[role=dialog], dialog"));

/**
 * Watches the page for edits inside a card that has a Save button. Switches, checkboxes, selects
 * and text all count; search boxes, dialogs and anything marked data-no-dirty don't. Saving that
 * card (its own button or the Save bar) clears it.
 */
function useUnsaved(root: React.RefObject<HTMLDivElement | null>, pageId: string) {
  const [cards, setCards] = React.useState<HTMLElement[]>([]);
  const navigate = useNavigate();
  const confirmRef = React.useRef<ReturnType<typeof useConfirm> | null>(null);

  React.useEffect(() => setCards([]), [pageId]);

  React.useEffect(() => {
    const el = root.current;
    if (!el) return;
    const mark = (t: EventTarget | null) => {
      if (!(t instanceof HTMLElement)) return;
      if (t.closest("[data-no-dirty], [role=dialog], dialog, [role=menu]") || (t instanceof HTMLInputElement && t.type === "search") || t.getAttribute("role") === "combobox") return;
      const card = t.closest<HTMLElement>("[data-slot=card]");
      if (!card || !saveButtonOf(card)) return;
      setCards((c) => (c.includes(card) ? c : [...c, card]));
    };
    const onEdit = (e: Event) => mark(e.target);
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t) return;
      const btn = t.closest("button");
      if (btn && SAVE_TEXT.test(btn.textContent?.trim() ?? "")) {
        const card = btn.closest("[data-slot=card]");
        if (card) window.setTimeout(() => setCards((c) => c.filter((x) => x !== card)), 0);
        return;
      }
      const toggle = t.closest("[role=switch], [aria-pressed], [role=radio], [role=checkbox]");
      if (toggle) mark(toggle);
    };
    const onSubmit = (e: Event) => {
      const card = (e.target as HTMLElement).closest("[data-slot=card]");
      if (card) window.setTimeout(() => setCards((c) => c.filter((x) => x !== card)), 0);
    };
    el.addEventListener("input", onEdit);
    el.addEventListener("change", onEdit);
    el.addEventListener("click", onClick);
    el.addEventListener("submit", onSubmit);
    return () => {
      el.removeEventListener("input", onEdit);
      el.removeEventListener("change", onEdit);
      el.removeEventListener("click", onClick);
      el.removeEventListener("submit", onSubmit);
    };
  }, [root, pageId]);

  // Drop cards that left the page (their section unmounted).
  const live = cards.filter((c) => c.isConnected);

  // Leaving the page: the browser asks on reload or close; links inside Roster ask here.
  React.useEffect(() => {
    if (!live.length) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onLink = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      void (async () => {
        if (confirmRef.current && (await leave(confirmRef.current, live))) {
          setCards([]);
          navigate(url.pathname + url.search + url.hash);
        }
      })();
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onLink, true);
    };
  }, [live.length, navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    cards: live,
    titles: live.map(cardTitle),
    clear: () => setCards([]),
    bindConfirm: (c: ReturnType<typeof useConfirm>) => (confirmRef.current = c),
    confirmLeave: (c: ReturnType<typeof useConfirm>) => leave(c, live),
    saveAll: () => {
      for (const card of live) saveButtonOf(card)?.click();
    },
  };
}

function leave(confirm: ReturnType<typeof useConfirm>, cards: HTMLElement[]) {
  const names = cards.map(cardTitle);
  return confirm({
    title: "Leave without saving?",
    description: `Your changes to ${names.join(" and ")} will be lost.`,
    confirmLabel: "Leave without saving",
    destructive: true,
  });
}

function SaveBar({ unsaved }: { unsaved: ReturnType<typeof useUnsaved> }) {
  const confirm = useConfirm();
  unsaved.bindConfirm(confirm);
  if (!unsaved.cards.length) return null;
  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className="bg-background/95 supports-[backdrop-filter]:bg-background/85 shadow-raised z-sticky sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] -mx-4 flex flex-wrap items-center justify-between gap-stack border-t px-4 py-2.5 backdrop-blur md:bottom-0 md:-mx-8 md:px-8"
    >
      <p className="text-sm" role="status">
        <span className="font-medium">Unsaved changes</span> in {unsaved.titles.join(" and ")}
      </p>
      <Button onClick={unsaved.saveAll}>Save</Button>
    </div>
  );
}

// ---- Recent changes (SET8) ---------------------------------------------------------------------

function RecentChanges({ areas }: { areas: string[] }) {
  const q = useSettingsHistory();
  const rows = (q.data ?? []).filter((c) => areas.includes(c.area)).slice(0, 3);
  return (
    <section aria-labelledby="recent-changes" className="border-t pt-4">
      <h3 id="recent-changes" className="text-muted-foreground flex items-center gap-inner text-sm font-semibold">
        <History className="size-4" aria-hidden /> Recent changes here
      </h3>
      {q.isPending ? null : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No changes recorded yet.</p>
      ) : (
        <ul className="text-muted-foreground mt-1 space-y-0.5 text-sm">
          {rows.map((c) => (
            <li key={c.id}>
              {formatDateTime(c.changedAt)}: <span className="text-foreground">{c.changedBy ?? "Someone"}</span> changed {c.fields.map((f) => f.field.replace(/([A-Z])/g, " $1").toLowerCase()).slice(0, 3).join(", ")}
              {c.fields.length > 3 ? ` and ${c.fields.length - 3} more` : ""}
            </li>
          ))}
        </ul>
      )}
      <Link to="/system#history" className="text-link text-sm underline-offset-4 hover:underline">
        See all changes and put one back
      </Link>
    </section>
  );
}
