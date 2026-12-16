import {
  BarChart3, Building2, CalendarDays, CalendarClock, Mail, Settings, Stethoscope, Users, Megaphone, ListChecks, Inbox, CheckSquare, FileText, FileSpreadsheet,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** Admin sidebar. Each workstream owns the page component for its routes (see routes/admin). */
export const ADMIN_NAV: NavItem[] = [
  { to: "/", label: "Calendar", icon: CalendarDays },
  { to: "/open-shifts", label: "Open Shifts", icon: Megaphone },
  { to: "/review", label: "Review", icon: Inbox },
  { to: "/tasks", label: "Tasks", icon: CheckSquare },
  { to: "/scribes", label: "Scribes", icon: Users },
  { to: "/providers", label: "Providers", icon: Stethoscope },
  { to: "/sites", label: "Sites", icon: Building2 },
  { to: "/sheets", label: "Sheets", icon: FileSpreadsheet },
  { to: "/meetings", label: "Meetings", icon: CalendarClock },
  { to: "/templates", label: "Templates", icon: Mail },
  { to: "/metrics", label: "Metrics", icon: BarChart3 },
  { to: "/settings", label: "Settings", icon: Settings },
];

export const SCRIBE_NAV: NavItem[] = [
  { to: "/", label: "My Shifts", icon: ListChecks },
  { to: "/open-shifts", label: "Open Shifts", icon: Megaphone },
  { to: "/provider-docs", label: "Provider docs", icon: FileText },
];
