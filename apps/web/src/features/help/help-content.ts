/**
 * "How this works" for each admin page (LIV7, docs/adr/0033), in GLOSSARY.md terms so chiefs
 * learn the same words the app uses. Keyed by the page's path; the longest matching prefix wins,
 * so "/scribes/:id" falls back to "/scribes" unless it has its own entry. A page without an entry
 * shows no Help button. Keep each entry short: what the page is for, then the few things people ask.
 */
export interface HelpTopic {
  title: string;
  /** One or two sentences: what this page is for. */
  summary: string;
  /** Short how-tos, each a question people ask and its answer. */
  points: { q: string; a: string }[];
  /** Words from the glossary used on the page. */
  terms?: { term: string; meaning: string }[];
}

export const HELP: Record<string, HelpTopic> = {
  "/": {
    title: "Calendar",
    summary: "Every Shift across the Sites you look after. Draft Shifts stay hidden from scribes until you publish them.",
    points: [
      { q: "How do I add or change a Shift?", a: "Tap an empty slot to add one, or open a Shift to change its scribe, times or notes. On a computer you can drag it to another day." },
      { q: "Why can't scribes see my changes?", a: "Draft Shifts only reach scribes after Publish. The Pre-publish Check lists double bookings, time off, untrained Sites and overtime first." },
      { q: "What do the warning icons mean?", a: "Shift Warnings: a clash, time off, overtime, missing Site Training or a Do-not-pair. You can still save; the warning is recorded." },
      { q: "How do I close a Site for a day?", a: "Add a Closure. Its Shifts are cancelled and the scribes are told." },
    ],
    terms: [
      { term: "Weekly Pattern", meaning: "A regular schedule that creates the same Shift every week (or every N weeks)." },
      { term: "Day Note", meaning: "A note for managers on one day, optionally for one Division." },
      { term: "Virtual Shift", meaning: "A remote Shift: no Site travel and no location check at clock-in." },
    ],
  },
  "/today": {
    title: "Today",
    summary: "What needs you today: call-outs, scribes not clocked in, open shifts starting soon and approvals waiting. Everything that's fine stays out of the way.",
    points: [
      { q: "Can Roster open on this page?", a: "Yes. Your name at the bottom of the menu, then Start on: Today." },
      { q: "How do I ask a question about the schedule?", a: "Press Ctrl K (or the search icon) and type it, for example “who works tomorrow at Northside?”." },
    ],
  },
  "/open-shifts": {
    title: "Open Shifts",
    summary: "Shifts with no scribe, and Posted Shifts that a scribe wants someone else to take.",
    points: [
      { q: "Who gets an Open Shift?", a: "It depends on its Fill Mode: First Claim gives it to the first eligible scribe who taps it; Request lets scribes ask and you pick one." },
      { q: "How do I approve a Shift Request?", a: "Tap Assign next to the scribe here, on the Approvals page, or straight from the notification on your phone." },
      { q: "How do I get the word out?", a: "Tick Shifts and press Announce to send a WhatsApp Announcement, or add a Shift Incentive with Bonus." },
      { q: "What is the Pickup Waitlist?", a: "Scribes who asked and lost. If the Shift opens again they get it offered first." },
    ],
    terms: [
      { term: "Open Reason", meaning: "Why the Shift is open (time off, call-out, departure, new provider), used in reports." },
      { term: "Partial Pickup", meaning: "A scribe offers to take part of the Shift; approving splits it in two." },
    ],
  },
  "/approvals": {
    title: "Approvals",
    summary: "Everything waiting for your yes or no in one list: pickups, swaps, time card corrections, Short Notice time off, call-outs and overtime.",
    points: [
      { q: "How do I approve quickly?", a: "Swipe a row right to approve or left to decline. You get four seconds to Undo before it is sent." },
      { q: "Can I approve several at once?", a: "Tick them (or Tick all) and press Approve. Rows with Shift Warnings are left out of Tick all so you look at them first." },
      { q: "What does OK mean on time off?", a: "Short Notice time off doesn't need approval: the scribe keeps finding coverage. OK records that you saw it; Deny refuses it." },
      { q: "Can I do this from a notification?", a: "Yes. Pickups, swaps, time card corrections, time off, call-outs and overtime all have Approve and Deny buttons on your phone." },
      { q: "Is there a keyboard shortcut?", a: "On a computer, J and K move between rows, A approves, D declines and U undoes the last one within four seconds." },
    ],
  },
  "/coverage": {
    title: "Coverage",
    summary: "Every Shift that still needs a scribe in the range you pick, plus call-outs and Shift Swaps to decide.",
    points: [
      { q: "How do I find someone?", a: "Use Smart Assign: it ranks eligible scribes by training, hours, Standby and distance. You still choose." },
      { q: "What happens when I approve a Call-out?", a: "That day's Shifts are posted for coverage and the right scribes are told." },
      { q: "What is Standby?", a: "Days a scribe said they can be called in at short notice. They are ranked first for same-day gaps." },
      { q: "Can I fill several at once?", a: "Tick the gaps with a suggested scribe and press Review. You see every assignment before anything is saved, and each row has Undo for a few seconds." },
      { q: "Where did Planning go?", a: "Planning moved here from the Calendar: schedule health, departures and suggested regular schedules." },
    ],
    terms: [{ term: "Do-not-pair", meaning: "A scribe and Provider who shouldn't work together. Assigning them shows a warning." }],
  },
  "/time-off": {
    title: "Time off",
    summary: "Time Off Requests from scribes, by how much notice they gave.",
    points: [
      { q: "Do I approve each request?", a: "Advance requests (2 months or more, unless changed in Settings) are approved at once and you find coverage. Short Notice ones: the scribe finds coverage and it is approved once every Shift is picked up. You can OK or deny them." },
      { q: "What about a Call-out?", a: "Time off for today or tomorrow is a Call-out and comes to the Chief Scribe at once." },
      { q: "What about a Leave of Absence?", a: "30 days or more. It is decided in Workday; record Workday's answer here and the Shifts open." },
      { q: "Who sees a request?", a: "Requests under 30 days go to the Chief Scribe for the Provider. Advance requests are approved at once and you find coverage; with less notice the scribe finds it and it is approved once every Shift is picked up." },
      { q: "Where do I fill the Shifts?", a: "On Coverage, which lists every Shift still without a scribe, most urgent first." },
    ],
    terms: [{ term: "Blackout Date", meaning: "A busy day when time off isn't allowed for a Division." }],
  },
  "/attendance": {
    title: "Attendance",
    summary: "Scribes clock in and out from the portal. Lateness, no-shows and missing clock-ins show here; the timesheet goes to payroll.",
    points: [
      { q: "Someone forgot to clock in. What now?", a: "Roster nudges them. If they still don't, they can send a Time Card Correction for you to approve." },
      { q: "What is Overtime Approval?", a: "When an assignment would take a scribe over their weekly hours, a senior role approves it first." },
      { q: "What is Pay Period Close?", a: "A checklist before the cutoff: corrections waiting, missing punches and overtime to approve." },
    ],
    terms: [{ term: "Time Code", meaning: "Paid time that isn't a Shift, like training or a meeting." }],
  },
  "/time-cards": {
    title: "Time card corrections",
    summary: "Scribes fix a clock-in or clock-out time they got wrong. The Chief Scribe of the Provider's Division approves.",
    points: [
      { q: "What does Late mean?", a: "It was sent after the pay period cutoff. Approve it, then enter it in Workday as a historical correction." },
      { q: "Can I approve several?", a: "Yes, on the Approvals page: tick them and press Approve." },
      { q: "Where are the reminder settings?", a: "In Settings, under Time card reminders: which days before the cutoff scribes are reminded, and at what time." },
    ],
  },
  "/review": {
    title: "Review",
    summary: "The Review Queue: changes the assistant proposes from email and the command bar. Nothing changes until you approve.",
    points: [
      { q: "Why does the assistant ask first?", a: "AI only proposes. Every change it suggests waits here for a person." },
      { q: "Where do LDA Requests come from?", a: "Emails or messages that mention a scribe's last day. Approve to set their Last Day Available." },
      { q: "Where did Leaving soon go?", a: "Leaving soon and LDA Requests due are on People, under Leaving. Review only holds suggestions." },
    ],
  },
  "/tasks": {
    title: "Tasks",
    summary: "Things someone has to do, from rules, WhatsApp shift requests, feedback, or added by hand.",
    points: [
      { q: "Where do automatic Tasks come from?", a: "Automation rules (Settings) and shared WhatsApp messages create them. Each says what created it." },
      { q: "How do I hand one over?", a: "Change its owner. If you're away, set someone to cover for you and they get your notifications." },
      { q: "What does Snooze do?", a: "It moves the due date to tomorrow, so the Task drops out of today's list without being lost." },
    ],
  },
  "/clients": {
    title: "Clients",
    summary: "The health systems you staff. Each Client has its own Divisions, and scribes of one Client can't see another's.",
    points: [{ q: "Who sees a Client?", a: "The Senior Account Manager sees all of them; a Senior Chief Scribe sees the Clients assigned to them; Chief Scribes see their own Divisions." }],
  },
  "/scribes": {
    title: "Scribes",
    summary: "Everyone who works Shifts: contact details, Home Division, training, status and Last Day Available.",
    points: [
      { q: "Can I edit any scribe?", a: "Chief Scribes edit scribes in their own Divisions. For another Division, send a Change Request to its Chief Scribe." },
      { q: "What is In Training or On Probation?", a: "Stages before a scribe works alone. Trainer Sign-off after each Training Shift suggests a Solo From date." },
    ],
    terms: [{ term: "Last Day Available (LDA)", meaning: "A scribe's last working day. Shifts after it open up." }],
  },
  "/change-requests": {
    title: "Change requests",
    summary: "Edits to scribes in another Division wait here for that Division's Chief Scribe.",
    points: [{ q: "What happens when I approve?", a: "The change is made to the scribe's profile and the person who asked is told." }],
  },
  "/people": {
    title: "Onboarding and people",
    summary: "New scribes from offer to solo, Requirements that expire, departures, hiring needs, Chart Audits and Coaching Goals.",
    points: [
      { q: "What is a Requirement?", a: "A badge, training or document with an expiry date. Roster reminds before it runs out." },
      { q: "How is the hiring need worked out?", a: "From the coverage forecast, upcoming LDAs and how long training takes, per Division." },
    ],
  },
  "/training": {
    title: "Training",
    summary: "Plan who shadows whom. A Training Shift puts the trainee with a Trainer on the Trainer's own Shift.",
    points: [{ q: "When can a trainee go solo?", a: "Trainer Sign-off after each Training Shift suggests a Solo From date; a manager confirms it." }],
  },
  "/providers": {
    title: "Providers",
    summary: "The clinicians scribes work with: their Division, Sites, language and gender preference, and coverage targets.",
    points: [
      { q: "Why must every Provider have a Division?", a: "The Division decides which Chief Scribe hears about their Shifts, call-outs and requests." },
      { q: "What does Language or Gender Preference do?", a: "Scribes who don't match can't pick up the Provider's Shifts in the portal; managers can still assign with a warning." },
    ],
  },
  "/sites": {
    title: "Sites",
    summary: "The clinics where Shifts happen: address, map pin, time zone, Site Info and Clinic Contacts.",
    points: [
      { q: "Why add a map pin?", a: "Clock-in checks the scribe is near the Site, and commute-aware suggestions use it." },
      { q: "What is Site Training?", a: "A scribe needs it before working at a Site alone; assigning without it shows a warning." },
    ],
  },
  "/sheets": {
    title: "Sheets",
    summary: "Google spreadsheets that list Sites, Providers or scribes. Press Check to read them; nothing changes until you apply.",
    points: [{ q: "Where does each value come from?", a: "A cell in the sheet. Open Provenance on any row to see which one." }],
  },
  "/meetings": {
    title: "Meetings",
    summary: "Intro Meetings with new scribes, booked through your Booking Link.",
    points: [{ q: "How do scribes book?", a: "Send them your Booking Link. It shows the hours you set in Settings and adds the meeting to your Google Calendar." }],
  },
  "/templates": {
    title: "Templates",
    summary: "Reusable Email Templates. Automatic ones are marked; edit their wording any time.",
    points: [],
  },
  "/chat": {
    title: "Chat",
    summary: "Chat with scribes: the Announcements channel for everyone, a home chat per client, Division channels, topics and direct messages.",
    points: [
      { q: "Who can see a channel?", a: "Scribes only see channels for their own client and Divisions. Announcements reach everyone." },
      { q: "What is a Shift Card?", a: "An Open Shift posted in chat. Scribes can pick it up right there if they are eligible." },
    ],
  },
  "/messages": {
    title: "Broadcasts",
    summary: "Notices scribes acknowledge, emails to a group of scribes, Announcement reminders, emails that didn't arrive, and Clinic Contacts.",
    points: [{ q: "What is a Notice?", a: "A message every scribe must tap Got it on. You can see who hasn't read it yet." }],
  },
  "/scribe-portal": {
    title: "Scribe portal",
    summary: "What scribes see in their own app: documents to read, tips they leave each other about providers, and how they're feeling.",
    points: [{ q: "How do scribes get the portal?", a: "They sign in to Roster with their work Google account; scribes only ever see the portal." }],
  },
  "/metrics": {
    title: "Metrics",
    summary: "How well Shifts are covered, how fast Open Shifts fill, and how much admin time automation saves.",
    points: [{ q: "Where do these numbers come from?", a: "They are computed from Roster's own records. AI only words summaries; it never makes up a number." }],
  },
  "/reports": {
    title: "Reports",
    summary: "Build and save your own reports, and print a quarterly business review for each client.",
    points: [{ q: "Can a report go to Google Sheets?", a: "Yes: open it in Google Sheets, or pick a live sheet that refreshes every night." }],
  },
  "/activity": {
    title: "Activity",
    summary: "The Activity Log: every change in Roster, who made it and when, and what Roster did on its own.",
    points: [],
  },
  "/system": {
    title: "System health",
    summary: "Missing data, background jobs, free-plan limits, settings history and who has manager access.",
    points: [
      { q: "What is the quarterly access review?", a: "Every quarter you confirm each manager's role and Divisions, or remove them." },
      { q: "Can I undo a settings change?", a: "Yes: Settings history shows who changed what, with Revert." },
    ],
  },
  "/share": {
    title: "Shared message",
    summary: "A WhatsApp message shared into Roster. Roster reads it for shift requests and turns them into Tasks for you to check.",
    points: [{ q: "Does anything change on its own?", a: "No. Roster only proposes; you review every request before it becomes a Task." }],
  },
  "/import": {
    title: "Import and export",
    summary: "Bring scribes and Shifts in from spreadsheets (such as a Humanity export), tidy duplicates, and get your data out.",
    points: [{ q: "Will an import overwrite my data?", a: "You see a preview first. Nothing changes until you confirm." }],
  },
  "/settings": {
    title: "Settings",
    summary: "Divisions and managers, time off and attendance rules, notifications, your Google connection, and switches for emails and paid features.",
    points: [
      { q: "Who can change settings?", a: "Senior roles. Chief Scribes see the parts for their own Divisions." },
      { q: "Why is a switch off?", a: "Features that email people or need a paid service (texts, backups) start off until you turn them on." },
    ],
  },
};

/** The help for a path: exact match, else the longest prefix ("/scribes/abc" uses "/scribes"). */
export function helpFor(pathname: string): HelpTopic | null {
  if (HELP[pathname]) return HELP[pathname]!;
  const keys = Object.keys(HELP)
    .filter((k) => k !== "/" && pathname.startsWith(`${k}/`))
    .sort((a, b) => b.length - a.length);
  return keys[0] ? HELP[keys[0]]! : null;
}
