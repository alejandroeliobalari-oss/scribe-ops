/**
 * Settings search (SET2, EVE6 docs/adr/0043): every Settings page with the names of its cards and
 * fields, so one search box (on the Settings page, and in the command bar from any page) can jump
 * straight to a field. Kept apart from the cards themselves so the command bar doesn't load them.
 * settings-index.test.ts checks each card title and field label on a page is listed here.
 */
import { tunableTerms, type Permission } from "@scribe-ops/shared";

/** Who sees a page: anyone (null), or a manager with any of these permissions. */
export type SettingsPerm = Permission | Permission[] | null;

export const canSeeSettingsPage = (e: { perm: SettingsPerm }, permissions: readonly Permission[]) =>
  !e.perm || (Array.isArray(e.perm) ? e.perm : [e.perm]).some((p) => permissions.includes(p));

export interface SettingsIndexEntry {
  id: string;
  label: string;
  description: string;
  perm: SettingsPerm;
  /** Settings history areas shown at the bottom (SET8). */
  areas?: string[];
  /** Setting names on this page, for search. */
  terms: string[];
}

export const SETTINGS_INDEX: SettingsIndexEntry[] = [
  {
    id: "you",
    label: "You",
    description: "Settings about you: how Roster looks on this device, your notifications, your Gmail, who covers for you, and where you're signed in.",
    perm: null,
    terms: ["Your Gmail", "Connect Gmail", "Task rules", "Row spacing", "Density", "Compact", "Comfortable", "My notifications", "Your notifications", "Push", "Email me", "Text me", "Quiet hours", "One email a day", "Daily email", "Cover when away", "Your devices", "Sign out", "Display on this device"],
  },
  {
    id: "company",
    label: "Company",
    description: "Your company's name, logo and time zone, who can sign in, and the numbers you text from.",
    perm: "settings",
    terms: ["Company details", "Company name", "Notice sender name", "Sender name", "From name", "Logo", "Upload logo", "Branding", "Sign-in rule", "Allowed email domains", "Email domain", "Messaging numbers", "Phone number", "WhatsApp number", "Time zone", "Company time zone", "Timezone", "Eastern", "Central", "Mountain", "Pacific", "Arizona", "Alaska", "Hawaii"],
  },
  {
    id: "team",
    label: "Team",
    description: "Divisions, managers, and the limits and WhatsApp group each division uses.",
    perm: "team",
    areas: ["division", "tunables"],
    terms: ["Divisions", "Add division", "Managers", "Add manager", "Resend invite", "Settings by division", "WhatsApp group", "Divisions they manage", "New division name", "Division name", "Google sign-in email", "Make Chief Scribe", ...tunableTerms("team")],
  },
  {
    id: "structure",
    label: "Structure",
    description: "How your company is organized: your own levels, the groups at each, which level walls workers apart, where sites belong and who is assigned where.",
    perm: ["structure", "team"],
    terms: ["Your structure", "Levels", "Edit levels", "Add level", "New level name", "Put it above", "Wall", "Change the wall", "Move the wall", "No wall", "Groups", "Add group", "Find a group", "Regions", "Sites", "Managers", "Who's assigned where", "Org structure", "Org chart"],
  },
  {
    id: "roles",
    label: "Roles",
    description: "What each kind of manager can do and how much of the company they reach. Add your own roles beside the built-in ones.",
    perm: ["manage_roles", "team"],
    terms: ["Manager roles", "Add role", "Add a role", "Edit role", "Permissions", "How far it reaches", "Every group", "Only the groups they're assigned", "Start from", "What it's for", "Back to default", "Delete role", "Custom role", "Built-in", "Top access", "Daily work", "Directory and settings", "Team and access"],
  },
  {
    id: "words",
    label: "Words",
    description: "What you call the people you schedule, where they work and who they work with, and the starter kit for your kind of work.",
    perm: "settings",
    areas: ["words"],
    terms: ["Words", "Your words", "Starter kit", "Medical scribes", "Medical assistants", "Terminology", "Labels", "Rename scribes", "Rename sites", "What we call", "One", "More than one", "Levels", "Manager roles"],
  },
  {
    id: "schedule",
    label: "Schedule",
    description: "Overtime limits, how far ahead scribes see shifts, and travel time between sites.",
    perm: "settings",
    areas: ["schedule", "tunables"],
    terms: ["Overtime warnings", "Hours per week", "Hours per day", "Publish through", "Travel time between sites", "Calendar", "Scribes already see shifts through", "Draft schedule", ...tunableTerms("schedule")],
  },
  {
    id: "filling",
    label: "Filling shifts",
    description: "How Roster chases open shifts, handles call-outs, keeps bonus shifts fair, and when the on-call chief, risk check and shift confirmations kick in.",
    perm: "settings",
    areas: ["coverage", "chief_ops"],
    terms: ["Escalation", "Re-announce", "Alert the chief", "Call-outs", "Pickup waitlist", "Fair share of first to claim", "Standby list", "Shift swaps", "Morning open-shift email", "Filling open shifts", "Most first-to-claim pickups per scribe a week", "Send at", "Office hours", "On call", "On-call chief", "Tomorrow's risk check", "Shift confirmations", "Confirm shifts", "Chief daily operations"],
  },
  {
    id: "time-off",
    label: "Time off",
    description: "When time off is approved at once, pay holidays, attendance points and leaves.",
    perm: "settings",
    areas: ["time_off", "time_cards"],
    terms: ["Time off rules", "Approved at once", "Pay period", "Leaves of absence", "Workday leave steps", "Advance deadline", "Time card reminders", "Reason scribes see", "Approved at once with this much notice", "Counts as a call-out when it starts", "A pay period that started on", "Early clock-ins, clock-outs and points", "Pay holidays", "Reminders and leaves of absence", "Remind scribes", "Clocking in earlier than the window", "Use attendance points", "Workday leave steps (one per line)", "Ask a scribe still clocked in after the shift ends", "Points roll off after", "Tell senior managers at", "Remind scribes this long before the Advance deadline"],
  },
  {
    id: "attendance",
    label: "Attendance",
    description: "Clock in and out, attendance points, pay holidays, clock-in types, site locations and scribe requirements.",
    perm: "settings",
    areas: ["attendance"],
    terms: ["Clock in and out", "Early clock-ins", "Attendance points", "Pay holidays", "Late after", "Can clock in early", "Clock-in types", "Workday code", "Site locations", "Credentials", "Scribe requirements", "Scribes add it", "Needs a document", "Warn (days before)", "Probation review", "Onboarding stalled", "Clock-ins with no shift wait for approval before they count", "Renew every (months)", "Counts as at the site within", "Can clock in early by", "Tell the chief if not clocked in after", "Review hours off the schedule by more than", "Probation review after", "Onboarding stalled after"],
  },
  {
    id: "people",
    label: "People",
    description: "Chart quality scores, the hiring planner and departed scribes' data.",
    perm: "settings",
    areas: ["people", "tunables"],
    terms: ["QAA eval scores", "Quality assurance audit", "Hiring planner", "Weeks of training", "Departed scribes", "Departed scribe data", "Quality, hiring and training", "QAA eval scores (optional)", "Hours a week per scribe", "Weeks to recruit", "Remove phone and personal email after (months)", ...tunableTerms("people")],
  },
  {
    id: "training",
    label: "Training steps",
    description: "The steps new people work through, in order: who does each one, when it's due, the trainer sign-off. Edit a draft, preview who it affects, then publish.",
    perm: "settings",
    terms: ["Training paths", "Training steps", "Onboarding steps", "First-week checklist", "Trainer sign-off", "Sign-off checklist, one item per line", "Full sign-offs to finish this step", "Full sign-offs before Solo From is suggested", "Add path", "New path name", "Make default", "Add step", "Publish", "Before you publish", "Due", "Who does it"],
  },
  {
    id: "shift-rules",
    label: "Shift rules",
    description: "What someone needs before they work a shift: a current credential, finished training, site training, the provider's language and gender. Each rule is a hard block or keeps people from picking the shift up. Edit a draft, see who it affects, then publish.",
    perm: "settings",
    terms: ["Shift rules", "Hard block", "Hard blocks", "Pickups only", "Required credentials", "Required training", "Site training", "Language and gender preference", "Eligibility", "Add rule", "Before you publish", "Who it affects"],
  },
  {
    id: "clients",
    label: "Clients",
    description: "How client health is scored, what counts as a staffing risk, client reminders, and the client logins' monthly email and satisfaction question.",
    perm: "settings",
    areas: ["tunables"],
    terms: ["Client health", "Health score", "Weights", ...tunableTerms("clients")],
  },
  {
    id: "email",
    label: "Email and Google",
    description: "Your Google connection, which emails go out on their own, and booking link hours.",
    perm: "settings",
    areas: ["email"],
    terms: ["Google account", "Connect Google", "Automatic emails", "Provider notices", "Shift reminders", "Pickup emails", "Booking links", "Intro meetings", "Meeting length", "Time zone", "Days you take intro meetings", "Meeting length (minutes)", "Days ahead to offer", "Minimum notice (hours)"],
  },
  {
    id: "messaging",
    label: "Notifications and texts",
    description: "Phone notifications, the provider weekly preview, clinic emails, texts and WhatsApp.",
    perm: "settings",
    areas: ["messaging", "tunables"],
    terms: ["Phone notifications", "Provider weekly preview", "Clinic coverage emails", "Text messages", "WhatsApp Business number", "Notifications and messaging", ...tunableTerms("messaging")],
  },
  {
    id: "portal",
    label: "Scribe portal",
    description: "The Sunday schedule email, the monthly pulse, the exit survey and payday.",
    perm: "settings",
    areas: ["portal", "tunables"],
    terms: ["Sunday schedule email", "Monthly pulse", "Exit survey", "Payday", "Emails and surveys", "Send from", "Show a division's results from", "Days after a pay period ends", "Email each scribe their week", "Ask scribes one anonymous question a month", "Ask leaving scribes three questions", ...tunableTerms("portal")],
  },
  {
    id: "reports",
    label: "Report emails",
    description: "The Monday briefing, the monthly leadership report and the provider pulse.",
    perm: "settings",
    areas: ["reports"],
    terms: ["Monday briefing", "Monthly leadership report", "Monthly provider pulse", "Scribe intros to providers", "Preview", "Report emails", "Monday briefing to every manager", "Sends Mondays at", "Monthly leadership report on the 1st", "Monthly provider pulse on the 1st", "Email preview"],
  },
  {
    id: "automation",
    label: "Automation",
    description: "Rules that notify someone or add a task when something happens, and the assistant's last day available (LDA) requests.",
    perm: "settings",
    areas: ["assistant"],
    terms: ["Automation rules", "When this happens", "Ready-made templates", "Assistant", "LDA request schedule", "Then do this", "Who to notify", "Ready-made rules", "Assistant settings", "Ask every (weeks)", "And this many days before the LDA"],
  },
  {
    id: "security",
    label: "Security",
    description: "Idle sign-out, error alerts, support access, backups and the activity log export.",
    perm: "settings",
    areas: ["security"],
    terms: ["Idle sign-out", "Sign people out when idle", "Keep records for", "Error alerts", "Backups", "Export the activity log", "Your devices", "Minutes without activity", "Send alerts to", "Nightly copies to Cloudflare R2", "Signed-in devices", "Support access", "Let Roster support in"],
  },
  {
    id: "danger",
    label: "Danger zone",
    description: "Actions that can't be undone.",
    perm: "team",
    terms: ["Delete a division", "Remove a manager", "Remove access"],
  },
];

/** Pages and settings matching a query: page names first, then setting names, at most `limit`. */
export function searchSettings(pages: SettingsIndexEntry[], q: string, limit = 8): { page: SettingsIndexEntry; term?: string }[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const words = needle.split(/\s+/);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  return [
    ...pages.filter((p) => hit(p.label)).map((page) => ({ page })),
    ...pages.flatMap((page) => page.terms.filter(hit).map((term) => ({ page, term }))),
  ].slice(0, limit);
}

/** The address that opens a Settings page and highlights a setting on it. */
export const settingsHref = (page: string, term?: string) => `/settings?page=${page}${term ? `&find=${encodeURIComponent(term)}` : ""}`;
