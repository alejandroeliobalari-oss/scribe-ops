import {
  GraduationCap, HeartPulse, Timer, UserCheck, GitPullRequestArrow, FileChartColumn, Network, Repeat,
  Sun, ArrowLeftRight, BadgeCheck, BarChart3, Smartphone, MessageCircle, Clock, Building2, Radio, LifeBuoy, CalendarX, History, CalendarDays, CalendarClock, Mail, Settings, Stethoscope, Users, Megaphone, Inbox, CheckSquare, FileSpreadsheet,
  Hospital, Flag, type LucideIcon,
} from "lucide-react";
import type { FeatureFlagKey, Permission } from "@scribe-ops/shared";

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
}

export interface NavGroup {
  /** Read by screen readers and shown as a heading that collapses the group (NAV5); undefined for the first group. */
  label?: string;
  items: NavItem[];
}

/**
 * Admin sidebar, grouped by the job each page does (NAV4): the daily work first, then time,
 * people, outreach and reports. Each workstream owns the page component for its routes.
 */
export const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    items: [
      // Today (MET1, docs/adr/0031): what needs a manager today.
      { id: "today", to: "/today", label: "Today", icon: Sun },
      { id: "calendar", to: "/", label: "Calendar", icon: CalendarDays },
      { id: "open-shifts", to: "/open-shifts", label: "Open shifts", short: "Open", icon: Megaphone },
      { id: "coverage", to: "/coverage", label: "Coverage", icon: LifeBuoy, count: "coverage" },
      { id: "approvals", to: "/approvals", label: "Approvals", short: "Approve", icon: BadgeCheck, count: "approvals" },
      { id: "tasks", to: "/tasks", label: "Tasks", icon: CheckSquare },
      { id: "review", to: "/review", label: "Suggested changes", short: "Suggested", icon: Inbox, permission: "edit_directory", count: "review" },
    ],
  },
  {
    label: "Schedules and time",
    items: [
      // CLV1 (W4): Regular schedules is its own page at the Calendar's address.
      { id: "patterns", to: "/?tab=patterns", label: "Regular schedules", short: "Regular", icon: Repeat },
      { id: "time-off", to: "/time-off", label: "Time off", icon: CalendarX },
      { id: "time-cards", to: "/time-cards", label: "Time cards", icon: Clock, count: "time_cards" },
      { id: "attendance", to: "/attendance", label: "Attendance", icon: Timer, flag: "attendance" },
    ],
  },
  {
    label: "People and places",
    items: [
      // PPL9 (W6): who leads what, read-only.
      { id: "organization", to: "/organization", label: "Organization", short: "Org", icon: Network },
      { id: "clients", to: "/clients", label: "Clients", icon: Hospital },
      { id: "scribes", to: "/scribes", label: "Scribes", icon: Users },
      { id: "change-requests", to: "/change-requests", label: "Profile changes", short: "Profiles", icon: GitPullRequestArrow, flag: "scribe_profiles", count: "change_requests" },
      { id: "people", to: "/people", label: "Onboarding and people", short: "People", icon: UserCheck, flag: "people_tools" },
      { id: "training", to: "/training", label: "Training", icon: GraduationCap, flag: "people_tools" },
      { id: "providers", to: "/providers", label: "Providers", icon: Stethoscope },
      { id: "sites", to: "/sites", label: "Sites", icon: Building2 },
      { id: "sheets", to: "/sheets", label: "Sheets", icon: FileSpreadsheet, permission: "edit_directory" },
    ],
  },
  {
    label: "Outreach",
    items: [
      { id: "chat", to: "/chat", label: "Chat", icon: MessageCircle, flag: "chat" },
      // CHT7: Messages is now Broadcasts (the address stays /messages).
      { id: "messages", to: "/messages", label: "Broadcasts", icon: Radio },
      { id: "meetings", to: "/meetings", label: "Meetings", icon: CalendarClock, permission: "edit_directory" },
      { id: "templates", to: "/templates", label: "Automatic emails", short: "Emails", icon: Mail, permission: "settings" },
      { id: "scribe-portal", to: "/scribe-portal", label: "Scribe portal", short: "Portal", icon: Smartphone },
    ],
  },
  {
    label: "Reports",
    items: [
      { id: "metrics", to: "/metrics", label: "Metrics", icon: BarChart3 },
      // Senior Chief and leadership (docs/adr/0048): check-in packs, regular scribes, goals, end of day.
      { id: "leadership", to: "/leadership", label: "Leadership", short: "Lead", icon: Flag },
      { id: "reports", to: "/reports", label: "Reports", icon: FileChartColumn },
      { id: "activity", to: "/activity", label: "Activity", icon: History, permission: "team" },
      { id: "system", to: "/system", label: "System health", short: "System", icon: HeartPulse, permission: "settings" },
      { id: "import", to: "/import", label: "Import and export", short: "Data", icon: ArrowLeftRight, permission: "edit_directory" },
    ],
  },
];

export const ADMIN_SETTINGS: NavItem = { id: "settings", to: "/settings", label: "Settings", icon: Settings, permission: "settings" };

/** The phone tab bar's four pages until a person picks their own (SHL2, NAV2; Ale's default). */
export const DEFAULT_PHONE_TABS = ["today", "calendar", "open-shifts", "approvals"] as const;
export const PHONE_TAB_COUNT = 4;

/** The nav a manager with these permissions sees: items they can't use are left out, and empty groups too. */
export function navFor(permissions: readonly Permission[], flags: Partial<Record<string, boolean>> = {}): { groups: NavGroup[]; settings: NavItem | null } {
  const ok = (i: NavItem) => permissions.includes(i.permission ?? "schedule") && (!i.flag || flags[i.flag] !== false);
  const groups = ADMIN_NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(ok) })).filter((g) => g.items.length);
  // Settings holds Team too, so show it to anyone who can manage either.
  const settings = ok(ADMIN_SETTINGS) || permissions.includes("team") ? ADMIN_SETTINGS : null;
  return { groups, settings };
}

export const ADMIN_NAV: NavItem[] = [...ADMIN_NAV_GROUPS.flatMap((g) => g.items), ADMIN_SETTINGS];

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

/** The nav item a path belongs to, for the phone header and breadcrumbs. */
export function navItemFor(pathname: string, search = ""): NavItem | undefined {
  return ADMIN_NAV.find((i) => isNavActive(i, pathname, search));
}
