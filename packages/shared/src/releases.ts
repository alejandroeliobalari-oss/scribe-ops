/**
 * What's new (PLA6, docs/adr/0016): release notes shown once to each person after a release.
 * Add an entry at the TOP when you ship something people will notice; each line names who it
 * is for. Keep lines short and in plain words, like the rest of Roster.
 */
export type ReleaseAudience = "managers" | "scribes" | "everyone";

export interface Release {
  /** YYYY-MM-DD, or YYYY-MM-DD.n for a second release that day. Newest first. */
  id: string;
  title: string;
  items: { text: string; for: ReleaseAudience }[];
}

export const RELEASES: Release[] = [
  {
    id: "2026-12-20.1",
    title: "Switch between user types",
    items: [
      { for: "managers", text: "Senior Chief Scribes and Senior Account Managers can see Roster as each user type without signing out: open your account menu and pick one under See Roster as (Senior Account Manager, Senior Chief, Chief Scribe, Scribe, Client or Provider team)." },
      { for: "managers", text: "While you look, the bar at the top switches type in one click, or picks someone else of the same type. It stays read-only; Stop viewing takes you back." },
    ],
  },
  {
    id: "2026-12-19.96",
    title: "A shorter menu",
    items: [
      { for: "managers", text: "The menu is down from 31 entries to 16. Pages that do one job sit together: Open shifts under Coverage, Suggested changes and Profile changes under Approvals, Training under Scribes, Reports under Metrics." },
      { for: "managers", text: "A row of links at the top of those pages takes you between them. Every address, pin and phone tab you set up still works." },
      { for: "managers", text: "After a month, pages nobody in your role opens move to Less used at the bottom of the menu. Pin a page to keep it where it is." },
    ],
  },
  {
    id: "2026-12-19.95",
    title: "Client tools: next two weeks, requests, monthly email and a quarterly check",
    items: [
      { for: "managers", text: "Client logins now have three tabs: their dashboard, Next two weeks (each clinic day covered, being filled or closed, never a scribe's name) and Requests." },
      { for: "managers", text: "Clients can ask for coverage (a new provider or an extra clinic day) and raise a concern. Both land with the account manager: a task, plus New providers or Concerns on the client's page." },
      { for: "managers", text: "On the 2nd, each client's monthly email is drafted from Roster's numbers. Review and send it under the client's Monthly email tab, or let it send by itself." },
      { for: "managers", text: "Once a quarter, client logins rate their scribe support from 1 to 5. Answers are under Client voice and now count towards client health." },
      { for: "managers", text: "Client dashboards can show any single month and print as a clean PDF report. New client logins get a short welcome explaining each number." },
    ],
  },
  {
    id: "2026-12-19.9",
    title: "Scribe portal: shifts for you, more hours, check-out and shout-outs",
    items: [
      { for: "scribes", text: "Pick up opens on For you: shifts with providers and sites you follow, prefer, know or live near come first, each with a short reason. Switch to Soonest any time." },
      { for: "scribes", text: "Under Me, turn on I want more hours (dates and a weekly limit are optional). Your chiefs see you first when they fill shifts." },
      { for: "scribes", text: "After a shift, tap All good or tell your chief what went wrong. Every shift card has Directions, with parking and badge notes." },
      { for: "scribes", text: "Say thanks to a colleague from the Scribes page. It shows on their profile." },
      { for: "managers", text: "Coverage lists scribes who want more hours, and Smart assign puts them first. Reports > Check-out issues counts what scribes flag after shifts." },
      { for: "managers", text: "Scribe profiles show thank-yous from managers and colleagues; hide one that shouldn't be there. Sites have a new Badge note." },
    ],
  },
  {
    id: "2026-12-19.8",
    title: "Easier every day",
    items: [
      { for: "managers", text: "Rest on a scribe, provider or site name, or tap the small i after it, for their phone, division and next shift." },
      { for: "managers", text: "Your last 10 scribes, providers, shifts and clients are under Recent in your account menu and the search box. Pin any of them to the top of the menu." },
      { for: "managers", text: "Search finds settings too: type “idle” or “payday” and jump straight to it." },
      { for: "managers", text: "Roster can open on any page you like: choose it under Start on in your account menu." },
      { for: "managers", text: "A half-filled new shift, rule or email rule is kept on this device and offered back next time." },
      { for: "managers", text: "Report a problem or idea from your account menu, with a screenshot if you like. It goes straight to the change inbox." },
      { for: "managers", text: "How this works has a question box: ask in your own words and it answers from Roster's help." },
      { for: "scribes", text: "A half-filled time off request is kept on your phone until you send it." },
    ],
  },
  {
    id: "2026-12-19.7",
    title: "Client health and account tools",
    items: [
      { for: "managers", text: "Clients > Overview: every client's hours, coverage against its commitment, last six months and open concerns, with a green, amber or red health score. The ones that need you come first." },
      { for: "managers", text: "Open a client to log concerns with an owner and due date, keep meeting notes (a follow-up date adds a task), track requested providers to live, and see staffing risks." },
      { for: "managers", text: "Set a client's contract renewal and next business review dates to get reminders 60 and 14 days ahead. Open concerns now show in the business review pack." },
    ],
  },
  {
    id: "2026-12-19.6",
    title: "On call, tomorrow's risks and shift confirmations",
    items: [
      { for: "managers", text: "Coverage > On call: set who is on call for each division in the evenings and at weekends, then Repeat it. Outside office hours, call-outs and urgent notices go to them first." },
      { for: "managers", text: "Name a backup for your days off. On a day off, your backup gets your call-outs and requests automatically." },
      { for: "managers", text: "Tomorrow's risk check on Today, and as a 3 PM notification: open and unconfirmed shifts, new scribes, a provider's first day, training and overtime." },
      { for: "managers", text: "Call list on call-outs and open shifts: best match first, tap to call or text, one tap for what happened." },
      { for: "scribes", text: "Confirm your shifts for the coming week on My schedule, or with Confirm all on the reminder." },
      { for: "scribes", text: "Calling out after hours? You'll see the chief on call, with a button to text them." },
    ],
  },
  {
    id: "2026-12-19.3",
    title: "Notifications your way, snooze and what changed",
    items: [
      { for: "everyone", text: "My notifications: a phone, email and text switch for every kind of notification, quiet hours, and one email a day if you prefer. Managers: Settings > You. Scribes: Me > My notifications." },
      { for: "managers", text: "Snooze a task, an approval or a profile change until later today, tomorrow, next week or a time you pick. It leaves your list and counts, then comes back with a notification." },
      { for: "managers", text: "Calendar, Coverage, Open shifts, Tasks and Approvals mark what other people changed since you last looked, with a list to jump to each change." },
      { for: "managers", text: "System health > Feature usage shows which pages each role opens." },
    ],
  },
  {
    id: "2026-12-19.1",
    title: "Onboarding in one step",
    items: [
      { for: "managers", text: "Scribes > Add new hire: one form adds the scribe, books training shifts, sends the intro meeting link and the welcome email, and starts their first-week checklist." },
      { for: "managers", text: "People > Invites: invite every scribe to the portal at once and follow who signed in, put Roster on their phone and turned on notifications." },
      { for: "managers", text: "Settings > Team > Make Chief Scribe sets up a new chief with starter views, Task rules and a welcome email." },
      { for: "scribes", text: "New scribes get a first-week checklist on My schedule. Every 6 months Roster asks you to confirm your phone, email and emergency contact." },
    ],
  },
  {
    id: "2026-12-18.2",
    title: "Task rules",
    items: [
      { for: "managers", text: "Tasks > Task rules: make your own rules that add a task when an email arrives (from a scribe, a provider or an address, with words you choose) or when something happens, like a call-out." },
      { for: "managers", text: "Connect your Gmail in Settings > You so your email rules can read new mail. Roster only reads it and never keeps the email." },
    ],
  },
  {
    id: "2026-12-18",
    title: "Snooze chats",
    items: [
      { for: "everyone", text: "Tap the bell in a chat to snooze it for 1 hour, 8 hours, 24 hours or for good. @mentions still reach you unless you turn that off." },
      { for: "everyone", text: "The bell next to New message snoozes every chat at once." },
      { for: "everyone", text: "Type @ in a chat to mention anyone in it, scribes too." },
    ],
  },
  {
    id: "2026-12-17.9.9.1",
    title: "Scribe portal: tips, documents and a Sunday email",
    items: [
      { for: "scribes", text: "Leave a provider tip for the next scribe, and get your week by email every Sunday (turn it off under Me)." },
      { for: "scribes", text: "Under Me: documents, a profile photo and your work history. Time card shows paydays and cutoffs." },
      { for: "scribes", text: "The new speech-bubble button at the top sends feedback to the managers." },
      { for: "managers", text: "Scribe portal page: add documents, hide a provider tip, and see the anonymous monthly pulse by division. Senior roles also see exit surveys." },
      { for: "managers", text: "Feedback from scribes arrives as tasks with the page and device." },
    ],
  },
  {
    id: "2026-12-17.9.9",
    title: "Approve from your phone",
    items: [
      { for: "managers", text: "Approvals: every pickup, swap, time card correction, time off and call-out waiting for you in one list. Swipe right to approve, left to decline, or tick several and approve them together." },
      { for: "managers", text: "Approve or deny pickups, swaps, time card corrections and time off straight from the notification on your phone." },
      { for: "managers", text: "Every page has How this works, in Roster's own words." },
      { for: "everyone", text: "Long-press the Roster icon on your phone for Clock in, Pick up and Time off." },
      { for: "everyone", text: "Roster opens faster on phones, and the portal works with the largest text size." },
    ],
  },
  {
    id: "2026-12-17.9.8",
    title: "Today page, Ask Roster and @mentions",
    items: [
      { for: "managers", text: "Today shows call-outs, who hasn't clocked in, shifts open in the next 48 hours, approvals waiting and notes for your divisions. You can make it the page Roster opens on." },
      { for: "managers", text: "Ask Roster a question in plain English, like “What's open tomorrow?” or “Who called out this week?”." },
      { for: "managers", text: "Requests waiting over 2 days remind whoever should decide them, then senior managers." },
      { for: "managers", text: "Type @ and a manager's name in a shift comment, task or chat to let them know." },
      { for: "managers", text: "Explain this shift, in the shift window, tells you what happened to it. Settings has ready-made automation rules and four new triggers." },
    ],
  },
  {
    id: "2026-12-17.9.7",
    title: "Division review and QAA Evals",
    items: [
      { for: "managers", text: "Reports > Division review shows each division's weekly staffing and monthly numbers, ready to export to CSV or a Google Sheet." },
      { for: "managers", text: "Chart audits are now QAA Evals: count each of the 22 infractions on a scribe's profile, and the total feeds the monthly review." },
    ],
  },
  {
    id: "2026-12-17.9.6",
    title: "Open shifts: follow, waitlist and running late",
    items: [
      { for: "scribes", text: "Running late? Tell your managers from your schedule in two taps." },
      { for: "scribes", text: "Follow a provider or site to hear about their open shifts sooner. In Me, you can choose to hear only about what you follow." },
      { for: "scribes", text: "Not picked for a shift? You're on its waitlist and get the first chance if it opens again." },
      { for: "scribes", text: "Can only do part of a shift? Ask for just those hours (2 hours or more)." },
      { for: "managers", text: "Open shifts show why they're open, and Coverage counts them by reason." },
      { for: "managers", text: "Mark float scribes; Smart assign suggests them when a division's own scribes can't take a shift. Same-day suggestions favor scribes who live closer (home ZIP only)." },
      { for: "managers", text: "Site emergency on Coverage closes a site for today, tells its scribes and providers, and shows who has read it." },
    ],
  },
  {
    id: "2026-12-17.9.5",
    title: "Smarter publishing and planning",
    items: [
      { for: "managers", text: "Before you publish, a check lists double bookings, time off, untrained sites, overtime and do-not-pair across the drafts." },
      { for: "scribes", text: "When the schedule is published, you get one notice with only what changed for you." },
      { for: "managers", text: "Calendar > Planning: regular schedules at risk, a replacement for each schedule of a scribe who is leaving, and one-off shifts that could become regular." },
      { for: "managers", text: "Add a note to any day, keep a daily ops log per division, and see a whole year of coverage in Calendar > Year." },
      { for: "everyone", text: "Shifts can be virtual (remote): no site travel and no clock-in location check." },
    ],
  },
  {
    id: "2026-12-17.9.4",
    title: "Clients, business reviews and your own reports",
    items: [
      { for: "managers", text: "Reports: build your own report (pick the data, grouping and dates), save it for everyone, and keep it in a Google Sheet that refreshes every night." },
      { for: "managers", text: "Group sites into clients and print a quarterly business review for each one." },
      { for: "managers", text: "Set a coverage target for a provider, site or client on Metrics; you'll get an alert when the month is tracking below it." },
      { for: "managers", text: "Metrics now shows who wants more hours, each chief's workload, how far ahead each division publishes, and a compare with last year." },
      { for: "managers", text: "New sites get a checklist before their first shift, and you can switch on a short intro email to providers a week before a new regular scribe starts (Settings > Reports)." },
    ],
  },
  {
    id: "2026-12-17.9.1",
    title: "Part-day time off, leaves and pay period close",
    items: [
      { for: "scribes", text: "Ask for part of a day off: only the hours you pick need coverage, and you work the rest." },
      { for: "scribes", text: "Need 30 days or more? Send a leave notice from Time off and follow the Workday steps it shows." },
      { for: "scribes", text: "Roster reminds you to ask early before busy dates, and if you forget to clock out." },
      { for: "managers", text: "Attendance has a Close pay period checklist: corrections, missing punches and overtime, then sign off." },
      { for: "managers", text: "Timesheets flag holiday and weekend hours. Add holidays in Settings > Attendance." },
      { for: "managers", text: "Optional attendance points and an early clock-in rule are in Settings > Attendance." },
    ],
  },
  {
    id: "2026-12-17.9",
    title: "System health",
    items: [
      { for: "managers", text: "Senior managers: the new System health page lists missing data with links to fix it, shows when background jobs last ran, and tracks the free-plan limits." },
      { for: "managers", text: "Senior managers: see who changed which setting and put a change back, review manager access each quarter, and hand a manager's work to someone else in one step." },
    ],
  },
  {
    id: "2026-12-17.8",
    title: "Hiring, quality and training",
    items: [
      { for: "managers", text: "People shows how many scribes each division must hire and by when, and how many of each month's hires stay 90 and 180 days." },
      { for: "managers", text: "Log chart audit scores on a scribe's profile and see who is below target on People > Quality. Providers can rate this week's scribes from their schedule link." },
      { for: "managers", text: "Set coaching goals with follow-up dates; you get a reminder on the day." },
      { for: "managers", text: "Training has trainer capacity, sign-offs with a suggested solo date, and a skills matrix of scribes against sites and providers." },
      { for: "managers", text: "On Scribes, press Select to change skills, status or division for many scribes at once." },
      { for: "scribes", text: "Trainers: after each training shift you lead, sign it off under Me." },
    ],
  },
  {
    id: "2026-12-17.7",
    title: "Every feature is on",
    items: [
      { for: "managers", text: "Settings > Features is gone: everything Roster can do is now on for everyone." },
      { for: "managers", text: "Emails to providers and leadership, nightly backups and idle sign-out each have their own switch in Settings, and start off." },
    ],
  },
  {
    id: "2026-12-17.6",
    title: "Scribe profiles and change requests",
    items: [
      { for: "managers", text: "Open any scribe's profile to see everything on file in one place: contact, divisions, training, shifts and record." },
      { for: "managers", text: "Scribes can belong to several divisions. Chief Scribes edit the scribes in their divisions; for anyone else, edit them and send the change to their Chief Scribe to approve." },
      { for: "scribes", text: "See who works where in the new Scribes tab, with phone numbers (hide yours under Me), and what's on file about you." },
    ],
  },
  {
    id: "2026-12-17.5",
    title: "Type a change, and simple rules",
    items: [
      { for: "managers", text: "Type a change in Search, like “Give Sam's Tuesday shifts to Jordan”. It shows up in Review for you to approve." },
      { for: "managers", text: "When a provider emails a new regular schedule, the assistant suggests the change in Review." },
      { for: "managers", text: "Tasks about a shift close on their own once the shift is filled or cancelled." },
      { for: "managers", text: "Set simple rules in Settings, like telling a scribe's Chief Scribe when they go on probation." },
    ],
  },
  {
    id: "2026-12-17.4",
    title: "Search, View as and restore",
    items: [
      { for: "managers", text: "Press Cmd-K (Ctrl-K) or Search to find any scribe, provider, site, shift or task." },
      { for: "managers", text: "Going away? Set who covers for you in Settings; they get your notifications while you're out." },
      { for: "managers", text: "Deleted something by mistake? Restore shifts, providers and tasks from Activity for 90 days." },
    ],
  },
  {
    id: "2026-12-17.3",
    title: "Reports and a Monday briefing",
    items: [
      { for: "managers", text: "Metrics compares divisions, shows coverage per provider, call-out patterns, overtime and incentive spend, headcount and hours saved." },
      { for: "managers", text: "See expected gaps for the next 8 weeks and which open shifts are likely to go unfilled." },
      { for: "managers", text: "A Monday briefing email and a monthly report for leadership (Settings > Reports)." },
    ],
  },
  {
    id: "2026-12-17.2",
    title: "Time card corrections",
    items: [
      { for: "scribes", text: "Missed a clock-in or clock-out? Send a correction from the new Time card tab. You'll get a reminder before each pay period closes." },
      { for: "managers", text: "Time cards lists the corrections scribes send for your providers' shifts, to approve or deny." },
    ],
  },
  {
    id: "2026-12-17",
    title: "Safer by default",
    items: [
      { for: "everyone", text: "Notes and messages now warn you as you type if something looks like patient information, and refuse record numbers and birth dates." },
      { for: "everyone", text: "See where you're signed in and sign out a shared computer from another device." },
      { for: "managers", text: "Settings > Features lets you try new features with one division before everyone." },
      { for: "managers", text: "Settings > Security: how long records are kept, error alerts, a download of your data, and an activity log export for audits." },
    ],
  },
];

/** The notes a person should see: releases after `seenId` (or only the newest one, for someone new), for their audience. */
export function unseenReleases(audience: "managers" | "scribes", seenId: string | null, releases: readonly Release[] = RELEASES): Release[] {
  const fit = releases
    .map((r) => ({ ...r, items: r.items.filter((i) => i.for === "everyone" || i.for === audience) }))
    .filter((r) => r.items.length > 0);
  if (seenId === null) return fit.slice(0, 1);
  return fit.filter((r) => r.id > seenId);
}

export const latestReleaseId = (releases: readonly Release[] = RELEASES): string | null => releases[0]?.id ?? null;
