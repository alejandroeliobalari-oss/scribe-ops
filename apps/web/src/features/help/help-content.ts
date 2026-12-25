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
    summary: "Add, move and publish shifts for the sites you look after. Draft shifts stay hidden from scribes until you publish them.",
    points: [
      { q: "What does the Changed mark mean?", a: "Someone else changed it since you last opened this page. The line under the title counts the changes; press Show for the list and tap one to jump to it. Your own changes are never marked." },
      { q: "How do I add or change a shift?", a: "Tap an empty slot to add one, or open a shift to change its scribe, times or notes. On a computer you can drag it to another day." },
      { q: "Why can't scribes see my changes?", a: "Draft shifts reach scribes only after you publish. The pre-publish check lists double bookings, time off, untrained sites and overtime first." },
      { q: "What do the warning icons mean?", a: "A clash, time off, overtime, missing site training or a do-not-pair. You can still save; the warning is recorded." },
      { q: "How do I close a site for a day?", a: "Add a closure. Its shifts are cancelled and the scribes on them are told." },
    ],
    terms: [
      { term: "Weekly pattern", meaning: "A regular schedule that creates the same shift every week, or every few weeks." },
      { term: "Day note", meaning: "A note for managers on one day, for everyone or for one division." },
      { term: "Virtual shift", meaning: "A remote shift: no travel to a site and no location check at clock-in." },
    ],
  },
  "/today": {
    title: "Today",
    summary: "Your home page: today at a glance, what needs you, your tasks and meetings, what's coming up this week, open shifts over the next two weeks and how this pay period compares with the last. Everything that's fine stays out of the way.",
    points: [
      { q: "How does setup work in a new company?", a: "The checklist at the top lists what to set up. Press a step to open it. Steps tick themselves once the work is there, such as your first site. Skip any you don't need, or press Skip the rest to put the list away. Settings, Company brings it back." },
      { q: "Where do my meetings come from?", a: "Your own Google Calendar, read only, plus Roster's trainings and intro meetings. If it isn't connected yet, press Connect Google Calendar on the schedule card." },
      { q: "What counts as my tasks?", a: "Open tasks given to you, and tasks you made that aren't given to anyone else. Overdue ones come first." },
      { q: "Which pay period do the numbers cover?", a: "The current pay period, compared with the one before it. Pay periods are set in Settings, Time off." },
      { q: "Can Roster open on this page?", a: "Yes. Open your name at the bottom of the menu, then choose Start on: Today." },
      { q: "Can I change which cards show?", a: "Press Customize to hide sections and cards, or change the order of the cards. It's saved on this device." },
      { q: "How do I ask a question about the schedule?", a: "Press Ctrl K (or the search icon) and type it, for example “who works tomorrow at Northside?”." },
      { q: "What is Tomorrow's risk check?", a: "Tomorrow's shifts that could go wrong: still open, not confirmed, a new scribe, a provider's first day, a training shift or overtime. Each Chief Scribe also gets it as a notification at 3 PM when anything is on it." },
      { q: "Who is on call tonight?", a: "The On call card shows each division's on-call chief, with Text. Change the rota on Coverage, On call." },
    ],
  },
  "/open-shifts": {
    title: "Open shifts",
    summary: "Choose who gets each shift without a scribe, decide scribes' requests, and announce shifts on WhatsApp.",
    points: [
      { q: "What does the Changed mark mean?", a: "Someone else changed it since you last opened this page. The line under the title counts the changes; press Show for the list and tap one to jump to it. Your own changes are never marked." },
      { q: "Who gets an open shift?", a: "It depends on its fill mode. First to claim: the first eligible scribe who claims it gets it. Scribes ask: you choose from the scribes who ask." },
      { q: "How do I approve a shift request?", a: "Press Assign next to the scribe here, on Approvals, or straight from the notification on your phone." },
      { q: "How do I get the word out?", a: "Tick shifts and press Announce to send a WhatsApp announcement, or add a bonus to the shift." },
      { q: "What is the pickup waitlist?", a: "Scribes who asked for a shift and didn't get it. If the shift opens again, they're offered it first." },
    ],
    terms: [
      { term: "Posted shift", meaning: "A shift a scribe has put up for someone else to take." },
      { term: "Open reason", meaning: "Why the shift is open (time off, call-out, departure, new provider). Used in reports." },
      { term: "Partial pickup", meaning: "A scribe offers to take part of the shift; approving splits it in two." },
    ],
  },
  "/approvals": {
    title: "Approvals",
    summary: "Say yes or no to scribes' requests: pickups, swaps, time card corrections, short-notice time off, call-outs and overtime. Notifications about scribes' requests open here.",
    points: [
      { q: "How do I snooze something?", a: "Press Snooze and pick later today, tomorrow morning, next week or a time. It leaves your list and your counts (nobody else's) and comes back with a notification. Snoozed ones are listed at the bottom; Wake now brings one back." },
      { q: "What does the Changed mark mean?", a: "Someone else changed it since you last opened this page. The line under the title counts the changes; press Show for the list and tap one to jump to it. Your own changes are never marked." },
      { q: "How do I approve quickly?", a: "Swipe a row right to approve or left to decline. You have four seconds to undo before it's sent." },
      { q: "Can I approve several at once?", a: "Tick them (or Tick all) and press Approve. Rows with shift warnings are left out of Tick all so you look at them first." },
      { q: "What does OK mean on time off?", a: "Short-notice time off doesn't need approval: the scribe keeps looking for cover. OK records that you saw it; Deny refuses it." },
      { q: "Can I do this from a notification?", a: "Yes. Pickups, swaps, time card corrections, time off, call-outs and overtime all have Approve and Deny buttons on your phone." },
      { q: "Is there a keyboard shortcut?", a: "On a computer, J and K move between rows, A approves, D declines and U undoes the last one within four seconds." },
      { q: "How is this different from Suggested changes and Profile changes?", a: "Approvals holds requests from scribes. Suggested changes holds edits the assistant drafted. Profile changes holds edits other chiefs want to make to your scribes." },
    ],
  },
  "/coverage": {
    title: "Coverage",
    summary: "Fill every shift that still needs a scribe in the dates you choose, and decide call-outs and shift swaps.",
    points: [
      { q: "Where did the Open shifts page go?", a: "It is the Open shifts tab here: scribes' pickup requests, how each shift is filled, and announcing shifts on WhatsApp. Old links still open it." },
      { q: "Who are the scribes who want more hours?", a: "Scribes who turned on I want more hours in the portal. They are listed on Gaps with this week's hours, and Suggest a scribe puts them first unless that would put them into overtime." },
      { q: "What does the Changed mark mean?", a: "Someone else changed it since you last opened this page. The line under the title counts the changes; press Show for the list and tap one to jump to it. Your own changes are never marked." },
      { q: "How do I find someone?", a: "Press Suggest a scribe: it ranks eligible scribes by training, hours, standby and distance. You still choose." },
      { q: "What happens when I approve a call-out?", a: "That day's shifts are posted for cover and the right scribes are told." },
      { q: "What is standby?", a: "Days a scribe said they can be called in at short notice. They're ranked first for same-day gaps." },
      { q: "Can I fill several at once?", a: "Tick the gaps that have a suggested scribe and press Review. You see every assignment before anything is saved, and each row has Undo for a few seconds." },
      { q: "Where did Planning go?", a: "Planning moved here from the Calendar: schedule health, departures and suggested regular schedules." },
      { q: "How does the call list work?", a: "Press Call list on a call-out or an open shift. The best matches come first, with Call and Text buttons. After each call, tap what happened (no answer, left message, declined, said yes). It's saved on the shift's history, so the next chief sees who was already called." },
      { q: "Who is on call tonight?", a: "Open the On call tab. Pick a chief for each division and day, then Repeat this week to copy it forward. Outside office hours, call-outs and urgent notices go to the on-call chief first; the division's other chiefs get a quiet copy, and an urgent one if a call-out is still waiting after 15 minutes (Settings, Filling shifts)." },
      { q: "What happens on my day off?", a: "On the On call tab, name your backup and mark your days off. Approved time off on your own scribe record counts too. On those days your backup gets your call-outs, requests and notifications and sees your divisions, without you setting anything up that morning." },
      { q: "What is Not confirmed yet?", a: "Shifts in the next 2 days the scribe hasn't confirmed in the portal. Scribes are asked to confirm the next 7 days of shifts. Call or text them from the row." },
    ],
    terms: [
      { term: "Do-not-pair", meaning: "A scribe and provider who shouldn't work together. Assigning them shows a warning." },
      { term: "On-call chief", meaning: "The chief who answers a division's call-outs and urgent notices outside office hours." },
      { term: "Shift confirmation", meaning: "A scribe saying in Roster that they'll be at an upcoming shift." },
    ],
  },
  "/time-off": {
    title: "Time off",
    summary: "Find cover for scribes' time off, record leave answers from Workday, and set blackout dates.",
    points: [
      { q: "Do I approve each request?", a: "No. Requests with 2 months' notice or more (you can change this in Settings) are approved at once, and you find cover. With less notice, the scribe finds cover and the request is approved once every shift is picked up. You can OK or deny those." },
      { q: "Who sees a request?", a: "Requests for the next 30 days go to the Chief Scribe of the provider's division." },
      { q: "What about a call-out?", a: "Time off for today or tomorrow is a call-out. It goes straight to the Chief Scribe and shows on Approvals." },
      { q: "What about a leave of absence?", a: "Leave of 30 days or more is decided in Workday. Record Workday's answer here and the scribe's shifts open." },
      { q: "Where do I fill the shifts?", a: "On Coverage, which lists every shift still without a scribe, most urgent first." },
    ],
    terms: [{ term: "Blackout date", meaning: "A busy day when a division doesn't allow time off." }],
  },
  "/attendance": {
    title: "Attendance",
    summary: "Check who is late, missing or hasn't clocked in, and send the timesheet to payroll. Scribes clock in and out from their portal.",
    points: [
      { q: "Someone forgot to clock in. What now?", a: "Roster nudges them. If they still don't, they can send a time card correction for you to approve." },
      { q: "What is overtime approval?", a: "When an assignment would take a scribe past their weekly hours, a Senior Chief Scribe or the Senior Account Manager approves it first." },
      { q: "What is pay period close?", a: "A checklist before the cutoff: corrections waiting, missing punches and overtime to approve." },
    ],
    terms: [{ term: "Time code", meaning: "Paid time that isn't a shift, like training or a meeting." }],
  },
  "/time-cards": {
    title: "Time card corrections",
    summary: "Approve or deny the clock-in and clock-out fixes scribes send. You see the ones for providers in your divisions.",
    points: [
      { q: "What does Late mean?", a: "It was sent after the pay period cutoff. Approve it, then enter it in Workday as a historical correction." },
      { q: "Can I approve several?", a: "Yes, on Approvals: tick them and press Approve." },
      { q: "Where are the reminder settings?", a: "In Settings, under Time card reminders: how many days before the cutoff scribes are reminded, and at what time." },
    ],
  },
  "/review": {
    title: "Suggested changes",
    summary: "Approve or decline the changes the assistant drafted from email, WhatsApp and the command bar. Nothing changes until you approve.",
    points: [
      { q: "Why does the assistant ask first?", a: "The assistant only suggests. Every change it drafts waits here for a person." },
      { q: "Where do last day available (LDA) requests come from?", a: "Emails or messages that mention a scribe's last day. Approve to set their last day available." },
      { q: "Where did Leaving soon go?", a: "Leaving soon and LDA requests due are on Onboarding and people, under Leaving. This page only holds suggestions." },
      { q: "How is this different from Approvals?", a: "Approvals holds requests from scribes. This page holds edits the assistant drafted." },
    ],
  },
  "/tasks": {
    title: "Tasks",
    summary: "Work through your to-dos. Each task says what created it: a rule, a WhatsApp message, feedback, or a person.",
    points: [
      { q: "How do I snooze something?", a: "Press Snooze and pick later today, tomorrow morning, next week or a time. The task moves to the Snoozed tab, its deadline stays the same, and it comes back with a notification. Only your list changes." },
      { q: "What does the Changed mark mean?", a: "Someone else changed it since you last opened this page. The line under the title counts the changes; press Show for the list and tap one to jump to it. Your own changes are never marked." },
      { q: "Where do automatic tasks come from?", a: "Your own task rules, automation rules (in Settings), shift requests shared from WhatsApp, and emails the assistant read once you approve them in Suggested changes." },
      { q: "What about change requests?", a: "A Chief Scribe's request for something only a senior role can change arrives as a task. If you're a Chief Scribe, the ones you sent show here too." },
      { q: "How do I hand one over?", a: "Change its owner. If you're away, choose someone to cover for you and they get your notifications." },
      { q: "What does Snooze do?", a: "It moves the due date to tomorrow, so the task leaves today's list without being lost." },
    ],
  },
  "/tasks/rules": {
    title: "Task rules",
    summary: "Add tasks for yourself when an email, a chat message to you or an event comes in. Your rules are yours: nobody else sees them.",
    points: [
      { q: "Which emails does a rule read?", a: "New email in your own Gmail, connected when you first signed in or in Settings > You. Only email that arrives after you make the rule counts." },
      { q: "Does Roster keep my email?", a: "No. It reads the sender and subject, and the body only when a rule looks for words in it. It keeps the message id so it never adds the same task twice." },
      { q: "Can AI just watch my inbox?", a: "Yes. Turn on AI watches my inbox and chat at the top of Task rules. AI reads new email from scribes, providers and leadership and adds a task when something needs you. Email from leadership always becomes a task, and general announcements become FYI tasks with no due date. Your own rules go first." },
      { q: "Does AI read chat?", a: "Only messages sent to you: direct messages to you and chat messages that @mention you, once the Chat box is on under AI watches my inbox and chat. It never reads chats between scribes or other channel messages. Tasks AI makes are marked AI on the Tasks page: Keep them, or Dismiss them. Show AI to review lists them all." },
      { q: "What does Let AI decide do?", a: "Describe the emails you care about in your own words. After the sender and word checks, AI reads the email, decides if it fits, and writes the task's title, details and due date. Patient details are hidden from it first, and the email isn't kept. AI reads up to 100 emails a day for the whole team." },
      { q: "What if several rules match one email?", a: "Rules run top to bottom, and only the first one that matches adds a task. Use the arrows to change the order." },
      { q: "Why didn't a rule add a task?", a: "Open its activity under the rule. Replies in the same conversation, automatic emails like out-of-office replies, and emails with your skip words add nothing. A rule also stops after 20 tasks in an hour and tells you." },
      { q: "What if the subject has patient information?", a: "The subject is left out of the task title. The task still links to the email." },
      { q: "How fast does a rule run?", a: "Every 5 minutes. A rule about events starts with new ones, so turning it on doesn't add tasks for old call-outs." },
      { q: "How are these different from automation rules?", a: "Automation rules in Settings are the team's and notify roles. Task rules are yours and add tasks for you. A Chief Scribe's rules only see events in their divisions." },
    ],
  },
  "/organization": {
    title: "Organization",
    summary: "See every client, division and site, and who works where. Tap a count to open that list.",
    points: [
      { q: "Where do I change things?", a: "On the page each row links to: Clients, Scribes, Providers or Sites. This page only shows how they fit together." },
      { q: "Why don't I see every client?", a: "You see the clients and divisions you look after. The Senior Account Manager sees all of them." },
    ],
  },
  "/clients": {
    title: "Clients",
    summary: "How each health system you staff is doing (Overview), and how they're set up (Setup). Open a client for its health, concerns, meetings, new providers and staffing risk.",
    points: [
      { q: "How is health worked out?", a: "Every client starts at 100 and loses points for coverage under its commitment (95% without one), slow fills, call-outs, providers cancelling at short notice, open or overdue concerns, staffing risks and low client satisfaction. Green is 80 and up, amber 60 to 79, red under 60. The reasons are listed on the client's page." },
      { q: "Who gets reminded about concerns and dates?", a: "A concern's owner hears about it the day it goes overdue, then weekly. The Senior Account Manager gets reminders 60 and 14 days before a contract renewal or business review." },
      { q: "What does a meeting's follow-up do?", a: "It adds a task for the Senior Account Manager, due on the follow-up date." },
      { q: "What counts as a staffing risk?", a: "A provider with upcoming clinics whom one scribe or none has worked with in the last six months, a regular scribe leaving within 60 days, or a scribe still in training." },
      { q: "Who sees a client?", a: "The Senior Account Manager sees all of them. A Senior Chief Scribe sees the clients assigned to them. A Chief Scribe sees their own divisions." },
      { q: "What can a client login do?", a: "See their dashboard (any range or any single month, printable as a PDF), the next two weeks of clinics (covered, being filled or closed, never a scribe's name), ask for coverage and raise concerns. Requests show on the client's Requests tab, concerns on Concerns." },
      { q: "How does the monthly client email work?", a: "On the 2nd, Roster drafts last month's summary for each client with a login. Numbers are computed; the assistant only words the highlights. Review it on the client's Monthly email tab and send it, or switch on Send without review. Each login can turn the email off." },
      { q: "What is Client voice?", a: "Once a quarter, a week or more after their first visit, client logins are asked to rate their scribe support from 1 to 5. A rating of 3 or lower, or any comment, notifies the account manager. The last six months' average counts towards health." },
    ],
    terms: [
      { term: "Client health", meaning: "A score out of 100 from coverage, fills, call-outs, cancellations, concerns, staffing risk and client satisfaction." },
      { term: "Concern", meaning: "Something the client is unhappy about, with an owner and a due date, until it's resolved." },
      { term: "New providers", meaning: "Providers the client asked for, from requested to live." },
      { term: "Request", meaning: "A client's ask for coverage: a new provider or an extra clinic day." },
      { term: "Client voice", meaning: "The client's quarterly 1 to 5 rating of their scribe support." },
    ],
  },
  "/business-review": {
    title: "Business review",
    summary: "Print or share a quarterly business review for one client: coverage, staffing and what changed.",
    points: [{ q: "Where do the numbers come from?", a: "Roster's own records for that client's divisions. The assistant only words the summary; it never makes up a number." }],
  },
  "/scribes": {
    title: "Scribes",
    summary: "Find and edit scribes: contact details, home division, training, status and last day available (LDA).",
    points: [
      { q: "Can I hide a thank-you on a profile?", a: "Yes. Open the scribe's profile; under Thank-yous press Hide. The scribe stops seeing it, and you can show it again." },
      { q: "Can I edit any scribe?", a: "You can edit the scribes in your divisions. For anyone else, make the edit and Roster sends it to their Chief Scribe as a profile change." },
      { q: "What do In training and On probation mean?", a: "Stages before a scribe works alone. A trainer sign-off after each training shift suggests a solo date." },
      { q: "What does Add scribe, New hire do?", a: "One form adds the scribe, sets their home division and sites to train at, books training shifts with a trainer, sends the intro meeting link and the portal invite with a welcome email, and starts their first-week checklist. Each step then shows as done or failed, with Try again." },
      { q: "What's on a new scribe's first-week checklist?", a: "The scribe's steps of their training path: out of the box, put Roster on their phone, turn on notifications, add a phone number, read the handbook, see their training shifts and meet their chief. Roster ticks what it can tell. Their profile also shows the manager and trainer steps, like booking training shifts and the trainer sign-off, and you can tick any step there." },
      { q: "How do I change the training steps?", a: "In Settings, Training steps. Edit a draft (it saves as you go), check Before you publish to see what changes and who is partway through, then publish. People who already started keep the version they started on; new starts get the new one." },
    ],
    terms: [{ term: "Last day available (LDA)", meaning: "A scribe's last working day. Shifts after it open up." }],
  },
  "/change-requests": {
    title: "Profile changes",
    summary: "Approve or decline the edits other chiefs want to make to scribes in your divisions.",
    points: [
      { q: "How do I snooze something?", a: "Press Snooze and pick later today, tomorrow morning, next week or a time. It leaves your list and your counts (nobody else's) and comes back with a notification. Snoozed ones are listed at the bottom; Wake now brings one back." },
      { q: "What happens when I approve?", a: "The change is made to the scribe's profile and the person who asked is told." },
      { q: "How is this different from Approvals?", a: "Approvals holds requests from scribes. This page holds edits from other managers." },
    ],
  },
  "/people": {
    title: "Onboarding and people",
    summary: "Move new scribes from offer to solo, and keep track of requirements that expire, departures, hiring needs, chart audits and coaching goals.",
    points: [
      { q: "What is a requirement?", a: "A badge, training or document with an expiry date. Roster reminds the scribe before it runs out." },
      { q: "How is the hiring need worked out?", a: "From the coverage forecast, upcoming last days available (LDA) and how long training takes, per division." },
      { q: "How do I get everyone onto the portal?", a: "Open Invites, pick a division and press Invite not yet invited. The table follows each scribe from invited to signed in, on their phone and notifications on. Resend reaches everyone who hasn't signed in." },
      { q: "What is the details check?", a: "Every 6 months the portal asks scribes to confirm their phone, personal email and emergency contact, one tap if nothing changed. Details check lists who is overdue." },
    ],
  },
  "/training": {
    title: "Training",
    summary: "Plan who shadows whom. A training shift puts the trainee with a trainer on the trainer's own shift.",
    points: [{ q: "When can a trainee go solo?", a: "A trainer sign-off after each training shift suggests a solo date, and you confirm it." }],
  },
  "/providers": {
    title: "Providers",
    summary: "Keep each clinician's division, sites, language and gender preference, and coverage target up to date.",
    points: [
      { q: "Why must every provider have a division?", a: "The division decides which Chief Scribe hears about their shifts, call-outs and requests." },
      { q: "What does a language or gender preference do?", a: "Scribes who don't match can't pick up the provider's shifts in the portal. You can still assign them, with a warning." },
    ],
  },
  "/sites": {
    title: "Sites",
    summary: "Keep each clinic's address, map pin, time zone, site info and clinic contacts up to date.",
    points: [
      { q: "Where do scribes see parking and badge notes?", a: "On every shift card in the portal, under Directions, and on their next-shift card." },
      { q: "Why add a map pin?", a: "Clock-in checks the scribe is near the site, and commute-aware suggestions use it." },
      { q: "What is site training?", a: "A scribe needs it before working at a site alone. Assigning without it shows a warning." },
    ],
  },
  "/sheets": {
    title: "Sheets",
    summary: "Connect Google spreadsheets that list sites, providers or scribes. Press Check to read them; nothing changes until you apply.",
    points: [{ q: "Where does each value come from?", a: "A cell in the sheet. Open Provenance on any row to see which one." }],
  },
  "/meetings": {
    title: "Intro meetings",
    summary: "Send your booking link to new scribes and see the intro meetings they book.",
    points: [{ q: "How do scribes book?", a: "Send them your booking link. It shows the hours you set in Settings and adds the meeting to your Google Calendar." }],
  },
  "/templates": {
    title: "Automatic emails",
    summary: "Choose which emails Roster sends on its own when shifts change, change their wording, and write emails you reuse.",
    points: [
      { q: "Which emails go out on their own?", a: "The email rules on the Automatic tab, plus shift reminders. Each rule says when it fires, for which shifts, which email it sends and to whom. Edit, copy, turn off or delete any of them, or add your own with New rule." },
      { q: "How do I check a rule before it goes live?", a: "Open the rule and use Test rule with a shift. It shows who would get what, or why it wouldn't send. Nothing is sent." },
      { q: "How do I copy a provider's office staff?", a: "Add their addresses under Team emails on the provider's page, and leave Copy the provider's team on." },
    ],
  },
  "/chat": {
    title: "Chat",
    summary: "Talk with scribes: the Announcements channel for everyone, a home chat per client, division channels, topics and direct messages.",
    points: [
      { q: "Who can see a channel?", a: "Scribes see only the channels for their own client and divisions. Announcements reach everyone." },
      { q: "What is a shift card?", a: "An open shift posted in chat. Eligible scribes can pick it up right there." },
    ],
  },
  "/messages": {
    title: "Broadcasts",
    summary: "Send one thing to many scribes at once and check that it arrived: notices, group emails, announcement reminders and clinic contacts.",
    points: [{ q: "What is a notice?", a: "A message every scribe must tap Got it on. You can see who hasn't read it yet." }],
  },
  "/scribe-portal": {
    title: "Scribe portal",
    summary: "Manage what scribes see in their app: documents to read, tips they leave each other about providers, and how they're feeling.",
    points: [{ q: "How do scribes get the portal?", a: "They sign in to Roster with their work Google account. Scribes only ever see the portal." }],
  },
  "/metrics": {
    title: "Metrics",
    summary: "See how well shifts are covered, how fast open shifts fill, and how much admin time automation saves.",
    points: [{ q: "Where do these numbers come from?", a: "Roster's own records. The assistant only words summaries; it never makes up a number." }],
  },
  "/leadership": {
    title: "Leadership",
    summary: "Run the weekly check-in with each Chief Scribe, see every provider's regular scribe and backup, set division goals and read end-of-day summaries.",
    points: [
      { q: "Where do the check-in pack's numbers come from?", a: "Roster's own records for the last 7 days. The AI only words the short summary at the top." },
      { q: "What happens when I change a regular scribe?", a: "Every regular schedule for that provider moves to the new scribe. Future shifts update and both scribes get the usual schedule change notice." },
      { q: "When do chiefs get their end-of-day summary?", a: "At the end of office hours (Settings, Filling shifts), Roster drafts it from the day's call-outs, open shifts, check-out issues and client concerns. The chief edits it and sends it to the Senior Chief." },
    ],
  },
  "/reports": {
    title: "Reports",
    summary: "Build and save your own reports, review each division weekly and monthly, and print a quarterly business review for each client.",
    points: [
      { q: "What are check-out issues?", a: "After each shift the portal asks scribes how it went. Problems they flag (provider late, EHR down, left early, something else) go to the shift's chief and are counted under Check-out issues." },
      { q: "Can a report go to Google Sheets?", a: "Yes: open it in Google Sheets, or choose a live sheet that refreshes every night." },
    ],
  },
  "/activity": {
    title: "Activity",
    summary: "Look up any change in Roster: who made it, when, and what Roster did on its own.",
    points: [{ q: "How long is activity kept?", a: "At least a year. Change it in Settings, under Security." }],
  },
  "/system": {
    title: "System health",
    summary: "Fix missing data, check background jobs and free-plan limits, see who changed which setting, and review who has manager access.",
    points: [
      { q: "What is Feature usage?", a: "Which pages each role opened in the last 30 days, counted inside Roster once per person per page per day. Pages nobody opened are flagged, to help simplify the menu." },
      { q: "What is the quarterly access review?", a: "Every quarter you confirm each manager's role and divisions, or remove them." },
      { q: "Can I undo a settings change?", a: "Yes: Settings history shows who changed what, with Revert." },
    ],
  },
  "/share": {
    title: "Shared message",
    summary: "Check a WhatsApp message you shared into Roster, then let Roster turn the shift requests in it into tasks.",
    points: [{ q: "Does anything change on its own?", a: "No. Roster only suggests; you check every request before it becomes a task." }],
  },
  "/import": {
    title: "Import and export",
    summary: "Bring scribes and shifts in from spreadsheets (such as a Humanity export), tidy duplicates, and get your data out.",
    points: [{ q: "Will an import overwrite my data?", a: "You see a preview first. Nothing changes until you confirm." }],
  },
  "/settings": {
    title: "Settings",
    summary: "Set up divisions and managers, time off and attendance rules, notifications, your Google connection, and switches for emails and paid services.",
    points: [
      { q: "Where do I choose my notifications?", a: "Settings, You, My notifications: a phone, email and text switch for every kind, quiet hours and one email a day. Urgent ones like call-outs can't be switched off on your phone." },
      { q: "Who can change settings?", a: "Senior Chief Scribes and the Senior Account Manager. If you're a Chief Scribe, you see the parts for your own divisions." },
      { q: "Why is a switch off?", a: "Anything that emails people or needs a paid service (texts, backups) starts off until you turn it on." },
      { q: "How do I make someone a Chief Scribe?", a: "Settings, Team, Make Chief Scribe. Pick their divisions and, if they were a scribe, their scribe record (it stays active). They get starter calendar views, Task rules for call-outs, time off and sick emails, and a welcome email with first steps. Their manager sign-in must be a different email from their scribe one." },
      { q: "How do I find a setting?", a: "Type part of its name in Search settings, or press Ctrl K on any page and type it there. Roster opens the right page and marks the setting." },
      { q: "Where do I report a problem or ask for a change?", a: "Open your name at the bottom of the menu and choose Report a problem or idea. It's posted on the public feedback board once it's reviewed, without your name, so leave out names of scribes, providers, sites and patients. People can vote and comment there." },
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
