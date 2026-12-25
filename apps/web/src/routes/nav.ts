import {
  GraduationCap, HeartPulse, Timer, UserCheck, GitPullRequestArrow, FileChartColumn, Network, Repeat,
  Sun, ArrowLeftRight, BadgeCheck, BarChart3, Smartphone, MessageCircle, Clock, Building2, Radio, LifeBuoy, CalendarX, History, CalendarDays, CalendarClock, Mail, Settings, Stethoscope, Users, Inbox, CheckSquare, FileSpreadsheet,
  Hospital, Flag, type LucideIcon,
} from "lucide-react";
import { cap, type FeatureFlagKey, type Permission, type Words } from "@scribe-ops/shared";

/** Counts the shell can show beside a page (NAV3), from the Today summary. */
export type NavCount = "approvals" | "coverage" | "time_cards" | "change_requests" | "review";

export interface NavItem {
  /** Stable id for preferences (pins, phone tabs); the path without its leading slash, "calendar" for "/". */
  id: string;
  /** Where it goes. May carry a search, e.g. "/?tab=patterns". */
  to: string;
  label: string;
  /** Shorter label for the phone tab bar and the tablet rail, where space is tight. */
  short?: string;
  icon: LucideIcon;
  /** Hidden unless the manager has this permission (default: schedule, which every manager has). */
  permission?: Permission;
  /** Hidden unless this feature flag is on (docs/adr/0015). Every flag is on now; kept for old code. */
  flag?: FeatureFlagKey;
  /** A count of things waiting, shown as a badge (NAV3). */
  count?: NavCount;
  /** Shown only when the company has clients (a Client level, docs/adr/0070). */
  needsClients?: boolean;
  /** The menu's name for the whole entry when it differs from this page's own name (EVE1). */
  menuLabel?: string;
  menuShort?: string;
  /** Other pages under this menu entry (EVE1). Only on menu entries, one level deep. */
  sections?: NavItem[];
}

export interface NavGroup {
  /** Read by screen readers and shown as a heading that collapses the group (NAV5); undefined for the first group. */
  label?: string;
  items: NavItem[];
}

/**
 * Admin menu (EVE1, docs/adr/0050): one entry per job, 16 instead of 31 (plus Settings). Pages that do the same
 * job sit under one entry as `sections`: the entry goes to its own page, and every page of the
 * entry shows a row of links to the others (MenuSections in the shell). Every address stays the
 * same, so links, pins, phone tabs and start pages people already saved keep working.
 */
export const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    items: [
      // Today (MET1, docs/adr/0031): what needs a manager today.
      { id: "today", to: "/today", label: "Today", icon: Sun },
      {
        id: "calendar", to: "/", label: "Calendar", icon: CalendarDays,
        // CLV1 (W4): Regular schedules is its own page at the Calendar's address.
        sections: [{ id: "patterns", to: "/?tab=patterns", label: "Regular schedules", short: "Regular", icon: Repeat }],
      },
      {
        // Issue #60: Open shifts is a tab on Coverage now (/coverage#open-shifts); /open-shifts redirects.
        id: "coverage", to: "/coverage", label: "Coverage", icon: LifeBuoy, count: "coverage",
      },
      {
        id: "approvals", to: "/approvals", label: "Approvals", short: "Approve", icon: BadgeCheck, count: "approvals",
        // Everything waiting for a manager's yes or no.
        sections: [
          { id: "review", to: "/review", label: "Suggested changes", short: "Suggested", icon: Inbox, permission: "edit_directory", count: "review" },
          { id: "change-requests", to: "/change-requests", label: "Profile changes", short: "Profiles", icon: GitPullRequestArrow, flag: "scribe_profiles", count: "change_requests" },
        ],
      },
      // Task rules stay a link on the Tasks page (it already has one).
      { id: "tasks", to: "/tasks", label: "Tasks", icon: CheckSquare },
      {
        id: "time-off", to: "/time-off", label: "Time off", menuLabel: "Time and attendance", menuShort: "Time", icon: CalendarX, count: "time_cards",
        sections: [
          { id: "time-cards", to: "/time-cards", label: "Time card corrections", short: "Corrections", icon: Clock, count: "time_cards" },
          { id: "attendance", to: "/attendance", label: "Attendance", icon: Timer, flag: "attendance" },
        ],
      },
    ],
  },
  {
    label: "People and places",
    items: [
      {
        id: "scribes", to: "/scribes", label: "Scribes", icon: Users,
        // A scribe's whole life in Roster: hiring and onboarding, training, the intro meeting.
        sections: [
          { id: "people", to: "/people", label: "Onboarding and people", short: "People", icon: UserCheck, flag: "people_tools" },
          { id: "training", to: "/training", label: "Training", icon: GraduationCap, flag: "people_tools" },
          { id: "meetings", to: "/meetings", label: "Intro meetings", short: "Meetings", icon: CalendarClock, permission: "edit_directory" },
        ],
      },
      { id: "providers", to: "/providers", label: "Providers", icon: Stethoscope },
      { id: "sites", to: "/sites", label: "Sites", icon: Building2 },
      {
        id: "clients", to: "/clients", label: "Clients", icon: Hospital, needsClients: true,
        // PPL9 (W6): who leads what, read-only; clients sit at its top.
        sections: [{ id: "organization", to: "/organization", label: "Organization", short: "Org", icon: Network }],
      },
    ],
  },
  {
    label: "Messages",
    items: [
      { id: "chat", to: "/chat", label: "Chat", icon: MessageCircle, flag: "chat" },
      {
        // CHT7: Messages is now Broadcasts (the address stays /messages).
        id: "messages", to: "/messages", label: "Broadcasts", icon: Radio,
        sections: [{ id: "templates", to: "/templates", label: "Automatic emails", short: "Emails", icon: Mail, permission: "settings" }],
      },
      { id: "scribe-portal", to: "/scribe-portal", label: "Scribe portal", short: "Portal", icon: Smartphone },
    ],
  },
  {
    label: "Reports",
    items: [
      {
        id: "metrics", to: "/metrics", label: "Metrics", icon: BarChart3,
        sections: [{ id: "reports", to: "/reports", label: "Reports", icon: FileChartColumn }],
      },
      // Senior Chief and leadership (docs/adr/0048): check-in packs, regular scribes, goals, end of day.
      { id: "leadership", to: "/leadership", label: "Leadership", short: "Lead", icon: Flag },
      {
        id: "system", to: "/system", label: "System health", menuLabel: "System and data", menuShort: "System", icon: HeartPulse, permission: "settings",
        sections: [
          { id: "activity", to: "/activity", label: "Activity", icon: History, permission: "team" },
          { id: "import", to: "/import", label: "Import and export", short: "Data", icon: ArrowLeftRight, permission: "edit_directory" },
          { id: "sheets", to: "/sheets", label: "Sheets", icon: FileSpreadsheet, permission: "edit_directory" },
        ],
      },
    ],
  },
];

export const ADMIN_SETTINGS: NavItem = { id: "settings", to: "/settings", label: "Settings", icon: Settings, permission: "settings" };

/** The phone tab bar's four pages until a person picks their own (SHL2, NAV2; Ale's default; issue #60 swapped Open shifts for Coverage). */
export const DEFAULT_PHONE_TABS = ["today", "calendar", "coverage", "approvals"] as const;
export const PHONE_TAB_COUNT = 4;

/** Menu entries that never move to "Less used" (EVE1): the daily work and Settings. */
export const ALWAYS_SHOWN = new Set(["today", "calendar", "coverage", "approvals", "tasks", "settings"]);
export const LESS_USED_LABEL = "Less used";

/**
 * Menu names that are the company's words (docs/adr/0066): "Scribes" is "Medical assistants" for a
 * company that calls its workers that. Ids and addresses never change.
 */
const WORDED: Record<string, (w: Words) => { label: string; short?: string }> = {
  scribes: (w) => ({ label: cap(w.worker.many) }),
  providers: (w) => ({ label: cap(w.provider.many) }),
  sites: (w) => ({ label: cap(w.place.many) }),
  clients: (w) => ({ label: cap(w.client.many) }),
  "scribe-portal": (w) => ({ label: `${cap(w.worker.one)} portal`, short: "Portal" }),
};

/** A nav item (and its sections) with the company's words. Without words, as written. */
export function withWords<T extends NavItem | undefined>(item: T, words?: Words): T {
  if (!item || !words) return item;
  const named = WORDED[item.id]?.(words);
  return { ...item, ...named, ...(item.sections ? { sections: item.sections.map((x) => withWords(x, words)) } : {}) };
}

/**
 * The nav a manager with these permissions sees: pages they can't use are left out, and empty
 * entries and groups too. When an entry's own page is out but one of its sections is in, the first
 * section they can use leads the entry, under the entry's menu name.
 */
export function navFor(
  permissions: readonly Permission[],
  flags: Partial<Record<string, boolean>> = {},
  words?: Words,
  /** The company has no Client level (Me.noClients): client pages leave the menu (docs/adr/0070). */
  noClients = false,
): { groups: NavGroup[]; settings: NavItem | null } {
  const ok = (i: NavItem) => permissions.includes(i.permission ?? "schedule") && (!i.flag || flags[i.flag] !== false) && !(noClients && i.needsClients);
  const entry = (e: NavItem): NavItem | null => {
    const sections = (e.sections ?? []).filter(ok);
    if (ok(e)) return { ...e, sections };
    const [first, ...rest] = sections;
    if (!first) return null;
    // A client page gone for a company without clients: the section leads under its own name (Organization).
    if (noClients && e.needsClients) return { ...first, sections: rest };
    return { ...first, menuLabel: e.menuLabel ?? e.label, menuShort: e.menuShort ?? e.short, icon: e.icon, sections: rest };
  };
  const groups = ADMIN_NAV_GROUPS.map((g) => ({ ...g, items: g.items.map((i) => withWords(i, words)).map(entry).filter((i): i is NavItem => !!i) })).filter((g) => g.items.length);
  // Settings holds Team, Structure and Roles too, so show it to anyone who can manage any of them.
  const settings = ok(ADMIN_SETTINGS) || (["team", "structure", "manage_roles"] as const).some((p) => permissions.includes(p)) ? ADMIN_SETTINGS : null;
  return { groups, settings };
}

/** Every page in these groups, entries and their sections, in menu order (plus Settings). */
export function navPages(groups: NavGroup[], settings: NavItem | null = null): NavItem[] {
  return [...groups.flatMap((g) => g.items.flatMap((i) => [i, ...(i.sections ?? [])])), ...(settings ? [settings] : [])];
}

/** Every admin page, for lookups (help, usage report, page titles). */
export const ADMIN_NAV: NavItem[] = navPages(ADMIN_NAV_GROUPS, ADMIN_SETTINGS);

/** The name the menu shows for an entry. */
export const menuLabel = (i: NavItem) => i.menuLabel ?? i.label;
export const menuShort = (i: NavItem) => i.menuShort ?? i.short ?? menuLabel(i);

/** The entry's badge: its own count plus its sections'. */
export function menuCount(i: NavItem, counts: Partial<Record<NavCount, number>>): number {
  const keys = new Set([i.count, ...(i.sections ?? []).map((s) => s.count)].filter((k): k is NavCount => !!k));
  return [...keys].reduce((n, k) => n + (counts[k] ?? 0), 0);
}

/**
 * EVE1 with TRU2's usage data: entries nobody in this person's role opened in the last 30 days
 * move to a "Less used" group at the bottom. Daily work, pinned pages and the page you're on stay.
 * `used` holds the page ids the role opened; null means there isn't 30 days of data yet.
 */
export function foldLessUsed(groups: NavGroup[], used: ReadonlySet<string> | null, keep: ReadonlySet<string> = new Set()): NavGroup[] {
  if (!used) return groups;
  const quiet = (i: NavItem) => !ALWAYS_SHOWN.has(i.id) && ![i, ...(i.sections ?? [])].some((p) => used.has(p.id) || keep.has(p.id));
  const moved = groups.flatMap((g) => g.items.filter(quiet));
  if (!moved.length) return groups;
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !quiet(i)) })).filter((g) => g.items.length);
  return [...rest, { label: LESS_USED_LABEL, items: moved }];
}

/** The phone tabs for a person: their own pick when it still makes sense, else the default. */
export function phoneTabs(available: NavItem[], chosen: readonly string[] | null): NavItem[] {
  const byId = new Map(available.map((i) => [i.id, i]));
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((i): i is NavItem => !!i);
  const own = chosen ? pick(chosen) : [];
  if (own.length) return own.slice(0, PHONE_TAB_COUNT);
  return pick(DEFAULT_PHONE_TABS);
}

/**
 * Whether a nav item is the current page. "/" is the Calendar only without ?tab=patterns, and a
 * detail page (/scribes/abc) belongs to its list.
 */
export function isNavActive(item: NavItem, pathname: string, search: string): boolean {
  const [path, query] = item.to.split("?") as [string, string | undefined];
  const params = new URLSearchParams(search);
  if (query) {
    const want = new URLSearchParams(query);
    return pathname === path && [...want].every(([k, v]) => params.get(k) === v);
  }
  if (path === "/") return pathname === "/" && params.get("tab") !== "patterns";
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Whether a menu entry holds the current page: its own page or one of its sections. */
export function isMenuActive(item: NavItem, pathname: string, search: string): boolean {
  return [item, ...(item.sections ?? [])].some((p) => isNavActive(p, pathname, search));
}

/** The page a path belongs to, for the phone header and breadcrumbs: the closest match wins (/tasks/rules over /tasks). */
export function navItemFor(pathname: string, search = "", pages: NavItem[] = ADMIN_NAV): NavItem | undefined {
  return pages.filter((i) => isNavActive(i, pathname, search)).sort((a, b) => b.to.length - a.to.length)[0];
}

/** The menu entry a path belongs to. */
export function menuEntryFor(groups: NavGroup[], pathname: string, search = ""): NavItem | undefined {
  return groups.flatMap((g) => g.items).find((i) => isMenuActive(i, pathname, search));
}
