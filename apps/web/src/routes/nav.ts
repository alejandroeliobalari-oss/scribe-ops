import {
  GraduationCap, HeartPulse, Timer, UserCheck, GitPullRequestArrow, FileChartColumn,
  Sun, ArrowLeftRight, BadgeCheck, BarChart3, Smartphone, MessageCircle, Clock, Building2, MessagesSquare, LifeBuoy, CalendarX, History, CalendarDays, CalendarClock, Mail, Settings, Stethoscope, Users, Megaphone, Inbox, CheckSquare, FileSpreadsheet,
  Hospital, type LucideIcon,
} from "lucide-react";
import type { FeatureFlagKey, Permission } from "@scribe-ops/shared";

export interface NavItem {
  to: string;
  label: string;
  /** Shorter label for the phone tab bar, where space is tight. */
  short?: string;
  icon: LucideIcon;
  /** Shown in the phone tab bar; the rest live under "More". */
  primary?: boolean;
  /** Hidden unless the manager has this permission (default: schedule, which every manager has). */
  permission?: Permission;
  /** Hidden unless this feature flag is on for the manager (docs/adr/0015). */
  flag?: FeatureFlagKey;
}

export interface NavGroup {
  /** Read by screen readers and shown as a quiet heading in the sidebar; undefined for the first group. */
  label?: string;
  items: NavItem[];
}

/** Admin sidebar, grouped by the job each page does. Each workstream owns the page component for its routes (see routes/admin). */
export const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    items: [
      // Today (MET1, docs/adr/0031): what needs a manager today.
      { to: "/today", label: "Today", icon: Sun, primary: true },
      { to: "/", label: "Calendar", icon: CalendarDays, primary: true },
      { to: "/open-shifts", label: "Open Shifts", short: "Open", icon: Megaphone, primary: true },
      { to: "/approvals", label: "Approvals", short: "Approve", icon: BadgeCheck, primary: true },
      { to: "/coverage", label: "Coverage", icon: LifeBuoy },
      { to: "/time-off", label: "Time off", icon: CalendarX },
      { to: "/attendance", label: "Attendance", icon: Timer, flag: "attendance" },
      { to: "/time-cards", label: "Time cards", icon: Clock },
      { to: "/review", label: "Review", icon: Inbox, primary: true, permission: "edit_directory" },
      { to: "/tasks", label: "Tasks", icon: CheckSquare, primary: true },
    ],
  },
  {
    label: "People and places",
    items: [
      { to: "/clients", label: "Clients", icon: Hospital },
      { to: "/scribes", label: "Scribes", icon: Users },
      { to: "/change-requests", label: "Change requests", short: "Requests", icon: GitPullRequestArrow, flag: "scribe_profiles" },
      { to: "/people", label: "Onboarding and people", short: "People", icon: UserCheck, flag: "people_tools" },
      { to: "/training", label: "Training", icon: GraduationCap, flag: "people_tools" },
      { to: "/providers", label: "Providers", icon: Stethoscope },
      { to: "/sites", label: "Sites", icon: Building2 },
      { to: "/sheets", label: "Sheets", icon: FileSpreadsheet, permission: "edit_directory" },
    ],
  },
  {
    label: "Outreach",
    items: [
      { to: "/meetings", label: "Meetings", icon: CalendarClock, permission: "edit_directory" },
      { to: "/templates", label: "Templates", icon: Mail, permission: "settings" },
      { to: "/chat", label: "Chat", icon: MessageCircle, flag: "chat" },
      { to: "/messages", label: "Messages", icon: MessagesSquare },
      { to: "/scribe-portal", label: "Scribe portal", short: "Portal", icon: Smartphone },
    ],
  },
  {
    label: "Reports",
    items: [
      { to: "/metrics", label: "Metrics", icon: BarChart3 },
      { to: "/reports", label: "Reports", icon: FileChartColumn },
      { to: "/activity", label: "Activity", icon: History, permission: "team" },
      { to: "/system", label: "System health", short: "System", icon: HeartPulse, permission: "settings" },
      { to: "/import", label: "Import and export", short: "Data", icon: ArrowLeftRight, permission: "edit_directory" },
    ],
  },
];

export const ADMIN_SETTINGS: NavItem = { to: "/settings", label: "Settings", icon: Settings, permission: "settings" };

/** The nav a manager with these permissions sees: items they can't use are left out, and empty groups too. */
export function navFor(permissions: readonly Permission[], flags: Partial<Record<string, boolean>> = {}): { groups: NavGroup[]; settings: NavItem | null } {
  const ok = (i: NavItem) => permissions.includes(i.permission ?? "schedule") && (!i.flag || !!flags[i.flag]);
  const groups = ADMIN_NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(ok) })).filter((g) => g.items.length);
  // Settings holds Team too, so show it to anyone who can manage either.
  const settings = ok(ADMIN_SETTINGS) || permissions.includes("team") ? ADMIN_SETTINGS : null;
  return { groups, settings };
}

export const ADMIN_NAV: NavItem[] = [...ADMIN_NAV_GROUPS.flatMap((g) => g.items), ADMIN_SETTINGS];
