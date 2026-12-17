import {
  BarChart3, Building2, CalendarX, History, CalendarDays, CalendarClock, Mail, Settings, Stethoscope, Users, Megaphone, Inbox, CheckSquare, FileSpreadsheet,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  /** Shorter label for the phone tab bar, where space is tight. */
  short?: string;
  icon: LucideIcon;
  /** Shown in the phone tab bar; the rest live under "More". */
  primary?: boolean;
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
      { to: "/", label: "Calendar", icon: CalendarDays, primary: true },
      { to: "/open-shifts", label: "Open Shifts", short: "Open", icon: Megaphone, primary: true },
      { to: "/review", label: "Review", icon: Inbox, primary: true },
      { to: "/tasks", label: "Tasks", icon: CheckSquare, primary: true },
    ],
  },
  {
    label: "People and places",
    items: [
      { to: "/scribes", label: "Scribes", icon: Users },
      { to: "/availability", label: "Availability", icon: CalendarX },
      { to: "/providers", label: "Providers", icon: Stethoscope },
      { to: "/sites", label: "Sites", icon: Building2 },
      { to: "/sheets", label: "Sheets", icon: FileSpreadsheet },
    ],
  },
  {
    label: "Outreach",
    items: [
      { to: "/meetings", label: "Meetings", icon: CalendarClock },
      { to: "/templates", label: "Templates", icon: Mail },
    ],
  },
  {
    label: "Reports",
    items: [
      { to: "/metrics", label: "Metrics", icon: BarChart3 },
      { to: "/activity", label: "Activity", icon: History },
    ],
  },
];

export const ADMIN_SETTINGS: NavItem = { to: "/settings", label: "Settings", icon: Settings };

export const ADMIN_NAV: NavItem[] = [...ADMIN_NAV_GROUPS.flatMap((g) => g.items), ADMIN_SETTINGS];
