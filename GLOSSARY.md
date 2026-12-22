# Scribe Operations

The admin side of running a team of medical scribes across several sites: who works which shift, for which provider, and how gaps get filled and communicated.

## People

**Company**:
One business using Roster, with its own people, data and address (`<address>.<Roster domain>`). ScribeAmerica is one company like any other. In code and the database it is an org (`orgs`, `org_id`) (docs/adr/0067).
_Avoid_: Tenant, workspace, account (in the app's words)

**Company address**:
The part before the Roster domain that names a company, such as `scribeamerica`. Sign-in on it admits only that company's people. The bare domain is the shared root, where Google sign-in finishes; it sends each person on to their company by their email, since an email belongs to one company (docs/adr/0067).
_Avoid_: Subdomain, slug (in the app's words)

**Setup**:
The checklist a company that signed up sees on Today until it's finished or put away: details, who it schedules for, a starter kit, structure, sites, people, managers and email. Steps tick themselves from the company's own data (docs/adr/0072).
_Avoid_: Onboarding (that's a new scribe's first weeks), wizard

**Sign-in rule**:
The email domains a company's managers and workers may sign in with. None means any. Client and provider logins are exempt. Set in Settings > Company (docs/adr/0073).

**Shared number**:
Roster's text or WhatsApp number used by every company without its own. Messages to it are matched to a company by the sender's phone (docs/adr/0073).

**Roster staff**:
The people who run Roster itself, listed by email in `ROSTER_STAFF_EMAILS`. Being staff gives no access to any company (docs/adr/0071).
_Avoid_: Super admin, owner (for a person), Admin

**Owner console**:
The staff-only area at `/owner`: Companies, Sign-ups, Health and the Staff log (docs/adr/0071).
_Avoid_: Back office, admin panel

**Support access**:
A company letting Roster staff look inside it, read-only and for a set time, from Settings > Security. The company sees everything they open (docs/adr/0071).
_Avoid_: Impersonation, View as (that is the user type switcher)

**Suspended company**, **Closed company**:
One nobody can sign in to and whose jobs, messages and public links have stopped, with its data kept. Suspended is a pause; closed is for a company that is leaving. Staff can undo both (docs/adr/0071).
_Avoid_: Disabled, deleted

**Admin**:
Any of the three manager roles below, when the role doesn't matter: someone who uses the admin app rather than the Scribe Portal (docs/adr/0011).
_Avoid_: Lead, user

**Senior Account Manager**:
Oversees everything. Sees every Client and Division and can do everything in the app, including choosing which Clients each Senior Chief Scribe looks after (docs/adr/0035).
_Avoid_: Account manager, owner, super admin

**Senior Chief Scribe**:
Manages the Chief Scribes, Sites, the Scribe roster, Site Training and Provider assignments, settings and the team. Sees only the Clients they are assigned, or every Client while none are assigned (docs/adr/0035).
_Avoid_: Head scribe, lead chief

**Chief Scribe**:
Runs scheduling for the Providers in the Divisions they manage (one person may manage several). Sees only their Divisions' Scribes: those whose Home Division is theirs or who are assigned to one of their Providers (docs/adr/0035). Sees directories read-only and sends Change Requests.
_Avoid_: Division lead, supervisor

**Division**:
A group of a Client's Providers run by one or more Chief Scribes. A Provider's Shifts belong to their Division at whatever Site they happen; a Client's Sites are shared by its Divisions. A Division belongs to one Client at most.

**Level**:
One layer of a company's org structure, e.g. Client, Region, Division (docs/adr/0056). The Division level is always the lowest; a company can add its own Levels above it. One Level may be the **wall**: workers in different Groups there never meet.
_Avoid_: tier, layer

**Group** (structure):
A named place in the org structure at one Level, inside a Group at a higher Level, e.g. the East Region inside University of Miami. Clients and Divisions are Groups at their Levels. Sites and managers are assigned to Groups.
_Avoid_: node (in the UI), unit

**Scribe's Divisions**:
The Divisions whose Chief Scribes manage a Scribe's record; a Scribe can be in several. They don't limit where the Scribe works: they pick up Shifts in any Division (docs/adr/0023).

**Scribe Change Request**:
A Chief Scribe's proposed edit to a Scribe outside their Divisions: the changed fields and a note. Any Chief Scribe of that Scribe's Divisions (or a senior role) approves it, which applies the change, or decline it. Not a Change Request, which is a free-text Task for the senior roles (docs/adr/0023).
_Avoid_: Region, area, group

**Change Request**:
A Chief Scribe's note that a Site, Provider or Scribe needs updating (e.g. a provider's schedule changed). Becomes a Task for the senior roles.
_Avoid_: Ticket, edit request

**Scribe**:
A ScribeAmerica employee who documents for a Provider during a Shift. Signs in with Google to the Scribe Portal only (docs/adr/0009); reached at a personal email and on WhatsApp.
_Avoid_: Employee, staff, user

**Provider**:
A clinician a Scribe works for. Never signs in to the app. May have a first and last day (Provider Dates): no Shifts are made for them outside those days (docs/adr/0025).
_Avoid_: Doctor, physician, client

**Scribe Portal**:
The small part of the app a Scribe sees: their schedule, and shifts to pick up. They request or claim Open Shifts, Post their own Shifts and ask for time off there.
_Avoid_: Scribe app, scribe view, self-service

**In Training**:
A Scribe before their Solo From date (first day working solo). Can't pick up shifts.
_Avoid_: Trainee, new hire

**On Probation**:
A Scribe the Admin has barred from picking up shifts.
_Avoid_: Suspended, flagged

**Chart Audit**:
A numeric score a manager gives a Scribe's charting, with an optional short note about the work. Never chart content or patient details.
_Avoid_: Chart review, QA score

**Provider Rating**:
A Provider's 1 to 5 rating of a Scribe who worked with them that week, given from their read-only schedule link.
_Avoid_: Review, feedback score

**Trainer**:
A Scribe who can lead Training Shifts, with how many trainees they take at once and on which days.
_Avoid_: Preceptor, mentor

**Trainer Sign-off**:
The trainer's checklist after a Training Shift: what the trainee did on their own. Enough full sign-offs suggest a Solo From date.
_Avoid_: Evaluation, grading

**New Hire**:
Adding a Scribe with one form that also sets their Home Division and sites to train at, books Training Shifts, sends the Booking Link and the welcome email, and starts the First-week Checklist. Each step shows done or failed, with Try again.
_Avoid_: Onboarding wizard, intake

**First-week Checklist**:
Six things a new Scribe does in their first week (Roster on their phone, notifications, phone number, handbook, training shifts, meet their chief), shown in the portal until all are ticked.
_Avoid_: Onboarding tasks, to-do list

**Portal Invite**:
The email that tells a Scribe where and how to sign in to the portal. People > Invites sends it to many at once and follows who signed in.
_Avoid_: Activation email, registration

**Details Check**:
Every 6 months the portal asks a Scribe to confirm their phone, personal email and Emergency Contact.
_Avoid_: Profile audit, verification

**Coaching Goal**:
A goal a manager sets with a Scribe, with a follow-up date and an outcome (met or dropped).
_Avoid_: PIP, action item

**Last Day Available (LDA)**:
The last day a departing Scribe can work. Unknown until the Scribe confirms it.
_Avoid_: End date, termination date, last day

**LDA Request**:
An automatic email asking a Scribe to confirm or update their LDA.
_Avoid_: LDA check-in, survey

## Places and time

**Site**:
A clinic or hospital location where Shifts happen.
_Avoid_: Location, facility, clinic

**Site Training**:
The record that a Scribe is trained to work at a given Site.
_Avoid_: Certification, credential

**Shift**:
One block of time at a Site, for a Provider, normally covered by one Scribe.
_Avoid_: Slot, booking, assignment

**Weekly Pattern**:
A repeating definition (Provider, Site, weekdays, times, regular Scribe) that generates Shifts.
It repeats every week, every N weeks (counted from its start date's week), or monthly on chosen weeks of the month
("2nd and last Tuesday"). A Provider with different locations or hours on different days has one per day and Site.
Shown in the app as "Regular schedule".
_Avoid_: Template, recurring shift, rotation

**Closure**:
A day or days when no Shifts are made: a holiday (the whole org or one Site), a Site closure, or a Provider out of office. Adding one can cancel the Shifts already on those days; removing it restores them (docs/adr/0013).
_Avoid_: Blackout (that is a Blackout Date, when time off can't be planned), exception day

**Provider Cancellation**:
A Provider cancelling their clinic, so the Shifts are cancelled. Recorded with when the Provider told us; the Notice is Same day (told on the Shift's own Site-local day, or after it started), Prior day (the day before) or Advance (two or more days ahead). Reports, Provider cancellations counts them per Provider (docs/adr/0039).
_Avoid_: No-show (that is a Scribe), call-out (that is a Scribe), Provider out of office (planned; a Closure without a notice time)

**Draft Shift**:
A Shift on a date after the schedule's "published through" date. Only managers see it until they Publish the schedule, which tells Scribes once (docs/adr/0013).
_Avoid_: Tentative shift, hidden shift

**Virtual Shift**:
A Shift (or every Shift of a Weekly Pattern) the Scribe works remotely, from home. It still has a Provider, Site and Division, but no travel time between Sites, no Site Training check and no clock-in location check. Shown in the app as "Virtual (remote) shift" (docs/adr/0025).
_Avoid_: Online shift, home shift, telehealth shift

**Day Note**:
A manager-only note on one calendar day, for everyone or for one Division ("Dr. Lee in surgery AM"). Never patient information (docs/adr/0025).
_Avoid_: Calendar comment (that is a Shift Comment), memo

**Ops Log**:
A Division's running log for one day, for its managers: who called, what was covered, what's pending. Entries keep their author and time (docs/adr/0025).
_Avoid_: Daily report, journal

**Pre-publish Check**:
One report across the Draft Shifts before Publish: double bookings, time off, untrained Sites, overtime, do-not-pair and closed days. Publishing is never blocked by it (docs/adr/0025).
_Avoid_: Validation, audit

**Shift Preset**:
A saved one-off Shift shape (name, times, optionally Site and Provider), such as "Half day AM", to add in one tap.
_Avoid_: Template (that is an Email Template)

## Filling gaps

**Open Shift**:
A Shift with no Scribe assigned. The Admin assigns it, or Scribes ask for or claim it in the Scribe Portal.
_Avoid_: Unfilled shift, vacancy, gap

**Fill Mode**:
How an Open Shift gets filled: **Request** (Scribes ask, the Admin picks) or **First Claim** (first trained Scribe to claim gets it). First Claim goes to the first eligible Scribe (not In Training or On Probation).
_Avoid_: Claim type

**Shift Rule**:
Something a person must have before working a Shift: a current Credential, a finished training path, Site Training, or the Provider's language and gender preference. Covers every Shift, one group of the org structure (and everything under it) or one Site. Each is a **Hard block** (nobody can be given the Shift, managers included) or **Pickups only** (the person can't pick it up in the Scribe Portal; a manager can still assign it and sees a warning). Kept in versions in Settings > Shift rules: edit a draft, preview, publish (docs/adr/0064).
_Avoid_: Eligibility rule, requirement rule, policy

**Words**:
What a company calls the people it schedules, where they work and who they work with ("medical assistant", "clinic", "provider"), with the names of its Client and Division levels and built-in manager roles. Roster's menus, page titles and role labels use them. Set in Settings > Words; ScribeAmerica's words are the default (docs/adr/0066).
_Avoid_: Terminology, labels, vocabulary

**Starter Kit**:
A named set of Words plus default lists for a kind of work: **Medical scribes** (Roster's own) or **Medical assistants** (credential types, a "New medical assistant" training path and Shift Rules). Applying one renames at once and adds its lists as drafts; nothing is deleted (docs/adr/0066). Not the extras a new Chief Scribe gets set up with.
_Avoid_: Pack, template, blueprint

**Posted Shift**:
A Shift its Scribe has offered in the Scribe Portal for another Scribe to take. The poster keeps it until the Admin approves someone else.
_Avoid_: Trade, swap board, giveaway

**Shift Request**:
A Scribe's ask to be given an Open Shift or a Posted Shift. Made in the Scribe Portal, or arrives by email (as a Suggestion) or WhatsApp (as a Task, via a Shared Message); the Admin decides.
_Avoid_: Bid, application

**Drop Request**:
An older, per-Shift ask to come off a Shift, sent before Time Off Requests existed. Only already-pending ones remain; on Admin approval the Shift becomes an Open Shift.
_Avoid_: Cancellation, swap

**Time Card Correction**:
A Scribe's corrected in and out times (and unpaid break) for a past Shift, sent from the portal's Time card tab to the Chief Scribe of the Shift's Provider's Division. Due by 11:59 pm on the pay period's last day; one sent later is Late and needs a historical time card correction in Workday (docs/adr/0018).

**Time Off Request**:
A Scribe's ask for days off, under 30 days (longer is a leave of absence in Workday). Goes to the Chief Scribe of each affected Provider. **Advance** (at least 2 months' notice) is approved at once and its Shifts open for the Coverage Owner to fill; **Short Notice** (less, including same-day call-outs) posts the Shifts and is approved once other Scribes have taken them all (docs/adr/0012).
_Avoid_: Drop, PTO, availability

**Partial-day Time Off**:
A Time Off Request for part of one day, with a start and end time. Only the part of each Shift inside those hours opens; the Shift is split and the Scribe keeps the rest (docs/adr/0028).
_Avoid_: Half day, early leave

**Leave of Absence**:
Time off of 30 days or more. Roster doesn't approve it: the Scribe sends a notice with the Workday steps, their Shifts show **Pending leave**, and a manager records whether Workday approved it, which opens the Shifts or keeps them (docs/adr/0028).
_Avoid_: LOA (in screens), long time off

**Shift Swap**:
Two Scribes trading Shifts with each other: one proposes, the other agrees, then a manager approves and both Shifts change hands. A Posted Shift is a giveaway; a swap is a trade (docs/adr/0015).
_Avoid_: Trade, exchange

**Call-out**:
A Scribe telling Roster they can't make a Shift today or tomorrow. Their Chief Scribe approves, or after a set wait the Scribe confirms they told the chief and the Provider; then that day's Shifts are Posted as Short Notice Time Off (docs/adr/0015).
_Avoid_: No-show, sick call

**Standby**:
A day a Scribe said they're free to be called. Standby Scribes are asked first after a Call-out and rank higher in Smart Assign.
_Avoid_: On call, availability

**Smart Assign**:
Roster's ranking of who to put on a Shift: preferred and past pairings, Site Training, standby, hours that week; conflicts, time off and do-not-pair rule a Scribe out. It suggests; a manager assigns.
_Avoid_: Auto-assign, AI assign

**Do-not-pair**:
A Scribe a Provider won't work with. Never suggested, and can't pick up that Provider's Shifts. The opposite, **Preferred**, only ranks higher.
_Avoid_: Blacklist, ban

**Fair First Claim**:
The weekly cap on First Claim pickups per Scribe (by default 3 bonus Shifts), so the fastest Scribes don't take every bonus.
_Avoid_: Claim limit, quota

**Call-out**:
A Time Off Request that starts today or tomorrow (Settings > Time off rules sets the window). It follows the Short Notice rules, but the Chief Scribe is told at once and helps cover as Coverage Owner, managers can't deny it, and Blackout Dates don't stop it (docs/adr/0014).
_Avoid_: Sick call, no-show, drop

**Blackout Date**:
A day when Scribes can't plan time off (e.g. a holiday weekend or a go-live), for everyone or one Division. Call-outs still go through. Not a Closure: Shifts still happen on a Blackout Date (docs/adr/0014).
_Avoid_: Closure, freeze

**Recurring Unavailability**:
A weekly time a Scribe is usually not free, e.g. "Tuesdays after 15:00", set in the Scribe Portal. Information only: it shows on the calendar and as a Shift Warning, never blocks (Ale, docs/adr/0014).
_Avoid_: Availability, unavailability (the old date-based feature)

**Impact Preview**:
For a Time Off Request, the Shifts it takes and how many Scribes are free to cover each (no clash, no time off, allowed to pick up), shown to the Scribe before sending and to managers after.
_Avoid_: Forecast

**Coverage Owner**:
The Chief Scribe responsible for filling the Shifts of an Advance Time Off Request, or helping with a Call-out.
_Avoid_: Assignee

**Scribe Preferences**:
The days, Sites and hours a Scribe likes to work and a weekly hours wish, set in the Scribe Portal. Used to rank who to offer a Shift and to badge shifts that fit; never a rule.
_Avoid_: Availability, restrictions

**Kudos**:
A manager's short thank-you to a Scribe, usually for covering a Shift, shown in the Scribe Portal.
_Avoid_: Rating, review

**Personal Incentive**:
Money a Scribe offers, from their own pocket, to whoever covers their Shift for time off. Never a company bonus (that is a Shift Incentive).
_Avoid_: Bonus, tip

**Language** and **Gender Preference**:
What a Provider needs or prefers in a Scribe (e.g. Spanish; prefers a female scribe), overridable per Shift. Information only, never a pickup block.
_Avoid_: Requirement, restriction

**Site Info**:
Entrance, parking, clinic contact and EHR for a Site, written once and shown to Scribes on the Prep Card.
_Avoid_: Site notes

**Prep Card**:
The portal card for a Scribe's next Shift: Provider, Site Info, preferences, Preference Documents and Provider Tips.
_Avoid_: Briefing

**Provider Tip**:
A short, patient-safe note a Scribe writes about a Provider they work with, for the next Scribe (docs/adr/0027). One per Scribe and Provider; shown on the Prep Card by first name; a Chief Scribe of the Provider's Division can hide it.
_Avoid_: Handoff note, review

**Pay Calendar**:
The portal list of pay periods with their correction cutoff (11:59 pm on the last day) and payday (a set number of days after the period ends).
_Avoid_: Payroll calendar

**Calendar Link**:
A Scribe's private iCalendar feed URL that Google or Apple Calendar subscribes to. Anyone with the link can read it; resetting it revokes the old one.
_Avoid_: Calendar sync, export

**Open Reason**:
Why a Shift is open: Call-out, Time off, Departure (the regular Scribe left), New provider or Other. Roster fills it in when it can tell; a manager can change it. Coverage counts open shifts by reason.
_Avoid_: Gap cause

**Pickup Waitlist**:
Scribes whose request for a Shift lost. If that Shift opens again, they get it first and alone for a short hold (60 minutes by default), before everyone else hears.
_Avoid_: Queue, backup list

**Partial Pickup**:
A Scribe asks for only part of an Open Shift (at least 2 hours). When approved, the Shift is split and the rest stays open.
_Avoid_: Half shift

**Float Scribe**:
A Scribe who works across Divisions. Smart Assign ranks them first when a Division's own Scribes can't take a Shift.
_Avoid_: Floater, PRN

**Follow**:
A Scribe following a Provider or Site hears about its Open Shifts sooner (up to 60 days ahead) and can choose to hear about nothing else.
_Avoid_: Subscribe, favorite

**Reply YES**:
Answering an urgent Open Shift text with YES to claim or request it. Works only when texting is on.

## Communication

**Document Centre**:
Links and short text pages for Scribes (handbook, policies, Workday how-tos), under Me > Documents; a Notice can link one (docs/adr/0027). No file uploads.
_Avoid_: Library, files, Preference Document (that is per Provider)

**Sunday Schedule Email**:
Each Scribe's Monday-to-Sunday Shifts, emailed to their personal email on Sunday evening. On for everyone; each Scribe can turn it off under Me.
_Avoid_: Weekly digest

**Pulse**:
One anonymous 1-to-5 question a month in the portal. Roster keeps only counts per Division, never who answered what, and shows a Division once enough Scribes answered.
_Avoid_: Survey, poll (a Provider pulse is the provider satisfaction email)

**Exit Survey**:
Three questions (main reason for leaving, would you recommend working here, one thing to change) a Scribe sees once their Last Day Available is confirmed. Senior roles read the answers.
_Avoid_: Exit interview

**Announcement**:
A drafted WhatsApp message listing Open Shifts, which the Admin sends to the scribe group with one tap.
_Avoid_: Broadcast, post

**Chat**:
Roster's live messaging for scribes and managers (docs/adr/0024): channels, direct messages and Shift Cards.
_Avoid_: WhatsApp, group, chat board

**Main chat**:
The chat channel everyone is in, kept for Open Shifts, pickups and last-minute call-outs. Only while the org has no Clients: then each Client's Home chat takes its place (docs/adr/0035).
_Avoid_: Everyone channel, general

**Home chat**:
A Client's own chat channel, for its Scribes and the managers who look after it: Open Shift cards at its Sites, pickups and call-outs (docs/adr/0035).
_Avoid_: Location chat, client channel

**Announcements channel**:
The chat channel everyone reads and only managers post in. Not the same as an Announcement (the WhatsApp message).
_Avoid_: Announcement, news

**Division channel**:
A chat channel for one Division: its Chief Scribes, the senior roles, and the Scribes whose Divisions include it.
_Avoid_: Team chat

**Topic channel**:
A chat channel a manager makes for one subject, such as Tech support or Group events; it can be set so only managers post.
_Avoid_: Custom channel, room

**Direct message**:
A chat between exactly two people. Managers can't read other people's direct messages.
_Avoid_: DM, private chat

**Shift Card**:
An Open Shift or Posted Shift shown in chat, with the portal's own Pick up button.
_Avoid_: Shift post, shift message

**Provider Notice**:
An automatic email telling a Provider that their Scribe changed or their Shift is unfilled.
_Avoid_: Provider update, alert

**Pickup Email**:
An automatic email when a Scribe gets a shift they picked up: a confirmation to them, and a note to the Scribe who Posted it.
_Avoid_: Pickup notification

**Shift Reminder**:
An automatic email to a Scribe's personal email the day before their Shift.
_Avoid_: Notification

**Intro Meeting**:
A first meeting between the Admin and a newly hired Scribe, booked by the Scribe through a Booking Link.
_Avoid_: Onboarding call, orientation

**Booking Link**:
A page where a Scribe picks an Intro Meeting time from the Admin's free calendar slots.
_Avoid_: Scheduling link, calendly

**Notice**:
A policy or schedule message from the managers to a Segment of Scribes, shown at the top of the Scribe Portal. It may require the Scribe to acknowledge it ("I've read this"); managers see who hasn't.
_Avoid_: Bulletin, memo, announcement (an Announcement is the WhatsApp open-shift message)

**Segment**:
A group of Scribes to message: all active Scribes, those trained at a Site, those working in a Division, or those leaving in a month. Chief Scribes may only pick their own Divisions.
_Avoid_: Audience, list

**Segment Message**:
One email from the Admin's Gmail to each Scribe in a Segment.
_Avoid_: Bulk email, blast

**Provider Weekly Preview**:
An automatic email each week (Friday noon by default) telling a Provider which Scribe is on each of their Shifts next week.
_Avoid_: Weekly digest, schedule email

**Clinic Contact**:
A person at a Site, such as the clinic manager, who can be emailed (a Clinic Notice) when a Shift there in the next 7 days changes Scribe or has none.
_Avoid_: Site manager, front desk

**Shift Comment**:
A short message on a Shift's thread between its managers and its Scribe. Never patient information.
_Avoid_: Note (Shift notes are admin-only)

**Delivery Problem**:
An email that bounced, failed, or still waits to be sent (Google not connected), listed on Messages > Delivery.
_Avoid_: Error, failure

**Email Template**:
Reusable subject and body text, with placeholders, that the Admin manages and edits. Provider Notices, Shift Reminders and booking invites each use a fixed Email Template; the rest are for emails the Admin sends by hand.
_Avoid_: Canned response, snippet, macro

**Running Late**:
A Scribe telling their managers they'll be 5, 10, 15 or 30+ minutes late to today's Shift, from the portal. It can also email the clinic's contacts.
_Avoid_: Tardy notice

**Site Emergency**:
A Site closed for today (power outage, weather). Roster records a Closure, cancels that day's Shifts there, tells the Scribes and Providers, and shows who has read it.
_Avoid_: Shutdown, incident

## Assistant

**Task**:
A to-do for the Admin, made by hand, from an approved Suggestion, from a Shared Message, or by a Task Rule.
_Avoid_: Ticket, action item, reminder

**Task Rule**:
One manager's own "when this happens, add a task" rule: an email arriving in their Gmail (from a Scribe, a Provider or an address, with words in it) or a Roster event adds a Task for them. Only its owner sees it. Not an Automation Rule, which belongs to the team and lives in Settings.
_Avoid_: Filter, trigger, workflow

**Suggestion**:
A change the AI proposes after reading an email from a known Provider or Scribe (for example an LDA update or a new Task). Nothing changes until the Admin approves it.
_Avoid_: Recommendation, AI action, draft change

**Review Queue**:
The list of pending Suggestions waiting for the Admin's approval.
_Avoid_: Approval inbox, AI inbox

**Approvals**:
The manager page listing every request waiting for a yes or no from people: Shift Requests, Shift Swaps, Time Card Corrections, Short Notice Time Off Requests (OK or Deny), Call-outs and Overtime Approvals. Not the Review Queue, which holds the AI's Suggestions (docs/adr/0033).
_Avoid_: Inbox, to-do list

**Shared Message**:
WhatsApp messages the Admin shares or pastes into Roster. The AI turns each shift request in them into a Task linked to the Scribe and Shift; the text itself isn't kept (docs/adr/0008).
_Avoid_: WhatsApp import, forwarded message

**Today page**:
A manager's page of what needs them today, for the Divisions they look after: call-outs, who hasn't clocked in, Open Shifts in the next 48 hours, approvals waiting, Stale Requests, day notes, Unusual Patterns and Mentions. A manager can make it the page Roster opens on (docs/adr/0031).
_Avoid_: Dashboard, home, inbox

**Stale Request**:
A request (pickup, drop, swap, call-out, time card correction, overtime, Scribe change request) or open Task that has waited over 48 hours for a decision. Its owner is reminded once; after 96 hours senior roles are told too.
_Avoid_: Overdue item, old request

**Ask Roster**:
A plain-English question about the schedule, answered read-only from Roster's own numbers for the manager's Divisions. The AI only picks which ready-made question it is and words the answer.
_Avoid_: Chatbot, AI search

**Unusual Pattern**:
A call-out or lateness rate at a Site or for a Scribe that at least doubled in the last 4 weeks compared with the 12 weeks before (and rose by 1 in 10 shifts or more).
_Avoid_: Anomaly, red flag

**Mention**:
"@Name" in a Shift Comment, Task or chat message, which tells that manager and lists it on their Today page. Only managers can be mentioned.
_Avoid_: Tag, ping

## Records

**Attendance Record**:
Whether a Scribe showed up for one Shift (or one clock-in with no Shift): clock-in and clock-out times, present, late, no-show or excused, and how far from the Site the tap was. Never coordinates.
_Avoid_: Punch, timecard

**Time Code**:
What a clock-in is for, such as clinic shift, training shift, staff meeting, compliance training or precharting. Carries an optional Workday code for payroll.
_Avoid_: Clock type, pay code

**Training Shift**:
A trainee's Shift alongside a trainer's Shift with the same Provider, Site and time, as a shadow or reverse shadow.
_Avoid_: Shadow shift (in code)

**Overtime Approval**:
A senior role's yes or no on an assignment that would take a Scribe past an overtime limit. No takes the Scribe off the Shift.

**Early Clock-in**:
A clock-in more than the set minutes before a Shift starts. Settings > Attendance either refuses it or lets it through flagged for the Chief Scribe (docs/adr/0028).

**Pay Holiday**:
A day whose hours are flagged Holiday on the timesheet, set in Settings > Attendance (US federal holidays can be added in one tap). Saturday and Sunday hours are flagged Weekend without a list.
_Avoid_: Closure (a Closure stops Shifts; a Pay Holiday doesn't)

**Attendance Points**:
Optional points per late arrival, no-show and call-out that roll off after a set number of months. Off unless turned on in Settings > Attendance; managers only.
_Avoid_: Strikes, occurrences

**Pay Period Close**:
A Chief Scribe's checklist before a pay period ends: Time Card Corrections waiting, missing punches and overtime to approve for their Divisions, then a sign-off with their name and time.
_Avoid_: Payroll run, lock

**Requirement**:
Something a Scribe must keep current, such as a site badge or HIPAA training: a name, a completed date and an expiry date. Never results or health details.
_Avoid_: Credential, certification

**Provider Pulse**:
The monthly one-question email asking a Provider to rate scribe support from 1 to 5, with an optional comment.
_Avoid_: Survey, NPS

**Preference Document**:
A file uploaded to a Provider's record describing how they like to work. Never contains patient information.
_Avoid_: Provider preferences, preference sheet

**Sheet Source**:
A connected Google spreadsheet that lists Sites, Providers or Scribes. Read-only: the app never edits it.
_Avoid_: Sheet integration, import file

**Tab Reading**:
What one tab of a Sheet Source lists (Sites, Providers, Scribes or nothing usable) and which column holds which field. The AI proposes it; the app checks it against the cells. Values always come from cells, never from the AI.
_Avoid_: Mapping, AI extraction

**Provenance**:
The tab and cell a value came from, e.g. "Active Scribes!G3". Every value in a Sheet Preview and every applied field keeps it.

**Sheet Preview**:
The new and changed Sites, Providers and Scribes the Sheet Sources would bring in, each value with its Provenance. Nothing changes until the Admin applies it.
_Avoid_: Sync, auto-import

**Shift Incentive**:
Extra pay offered for working a Shift, as a dollar amount with an optional note (e.g. "per hour"). Set by the Admin; shown to Scribes wherever the Shift is offered and in Announcements.
_Avoid_: Bonus pay, differential, premium

**Precharted**:
Flag on a Shift whose charts are prepared ahead, shown to Scribes when they pick it up.

**Activity Log**:
Every change anyone made in Roster (who, when, what it was about, which fields), plus what Roster did on its own, such as automatic emails. Never stores field values or patient information.
_Avoid_: Audit trail, history, event log

**Notification**:
A message for one user. It always shows under the bell, and goes on to their phone (push), email or (urgent ones only, if they opted in) a text, per their Notification Settings. Admins hear about pickup requests, claims, Posted Shifts and Time Off Requests; Scribes hear about shifts added to or taken off their schedule, new Open Shifts, and denied requests. Some carry one-tap actions (Approve, Deny).
_Avoid_: Alert, push

**Notification Settings**:
Each user's own choice of channels beyond the bell: push on their devices, email, and texts for urgent notifications (off unless they turn it on), plus kinds to keep in the bell only.
_Avoid_: Preferences, subscriptions

**Urgent Notification**:
One that can't wait: a call-out needing approval, or an Open or Posted Shift starting within 36 hours. High-priority push, and a text to users who opted in.
_Avoid_: Emergency, alert

**Shift Warning**:
What giving a Shift to a Scribe would mean: a conflict with another of their Shifts, a Time Off Request, a date after their Last Day Available, or overtime past the limits in Settings > Schedule. A conflict blocks a portal pickup; the rest only warn.
_Avoid_: Validation, error

**Not in Sheet**:
Flag on a Site, Provider or Scribe that was matched to a Sheet Source before and is missing from it now. Never deactivated automatically.

**Feature Flag**:
Retired (2026-12-17). Was an on/off switch for a new feature in Settings > Features; every feature is now on, and the few that email people or need paid setup have their own switch where they live (docs/adr/0015).
_Avoid_: Toggle, experiment, beta

**Patient-Info Guard**:
The check that refuses text and uploads that look like patient information, and warns on text that might be (docs/adr/0015).
_Avoid_: PHI filter, HIPAA check

**Backup**:
A copy of Roster's data: nightly to Cloudflare R2 (off until Roster is paid for), or a download of your team's data from Settings > Security (docs/adr/0016).
_Avoid_: Snapshot, dump

**Retention**:
How long Roster keeps notifications, processed email ids, the sent email log, automation counts and the Activity Log before deleting them nightly.
_Avoid_: Purge, cleanup

**Idle Sign-Out**:
Signing a person out after a set time without using Roster, for shared clinic computers.
_Avoid_: Timeout, auto-logout
**Import**:
Bringing Scribes or future Shifts into Roster from a CSV file, Excel workbook or Google Sheet, after a preview. Only adds; never overwrites or deletes.
_Avoid_: Sync, migration, upload

**Possible Duplicate**:
Two Scribes, Providers or Sites that look like the same one: same email or phone, the same name written differently, or names one typo apart. Shown for a person to fix; never merged automatically.

**Export**:
A download of a list as CSV, or a copy opened as a new Google Sheet. The Full Data Export is every table the organization owns, one CSV each, in a zip.


**Coverage Forecast**:
Expected gaps per week for the next weeks: Open Shifts now, plus Shifts of Scribes leaving before them and Shifts on approved time off.

**Unfilled Risk**:
The chance an Open Shift is still unfilled when it starts, judged from how similar Open Shifts (same Site and weekday, same lead time) went before. High, medium or low.
_Avoid_: Prediction, AI score

**Monday Briefing**:
A short Monday email to each manager: this week's Open Shifts, the Coverage Forecast, departures, overtime risk and what's waiting on them.

**Monthly Report**:
A summary email to leadership on the 1st about the month before: coverage, call-outs, overtime and Shift Incentives, headcount and hours saved, by Division.

**Hours Saved**:
Admin time Roster's automation saved: each automated action times the minutes it takes by hand. An estimate.

**View As**:
A Senior manager looking at Roster exactly as another manager sees it. Read-only, and logged.

**Cover When Away**:
Dates when one manager gets another's notifications (and, for a Chief Scribe, their Divisions) while they're away.
_Avoid_: Delegate, proxy

**Recently Deleted**:
Shifts, Providers and Tasks deleted in the last 90 days, which can be restored from Activity.

**Command Bar**:
Typing a change in plain English in Search ("Move Sam's Tuesday shifts to Jordan"). It becomes a Suggestion in the Review Queue; nothing changes until someone approves.

**Automation Rule**:
A "when this happens, do that" rule set up in Settings, e.g. "When a scribe goes On Probation, notify their Chief Scribe." Rules only notify or add a Task.

**Client**:
A university or health system (e.g. University of Miami) with its Sites, its Divisions and their Providers. A Site and a Division each belong to one Client at most. Scribes of different Clients never see each other: the Client Wall (docs/adr/0035). Also used for the Business Review and Coverage Commitments.

**Client Health**:
A score out of 100 for each Client, worked out from coverage against its Coverage Commitment, time to fill, call-outs, short-notice Provider cancellations, open Client Concerns, Staffing Risk and Client Satisfaction. Green (80 and up), amber (60 to 79) or red, with the reasons listed. The weights are in packages/shared/src/client-success.ts (docs/adr/0045).

**Client Concern**:
Something a Client is unhappy about, logged with an owner and a due date and tracked to resolved. A Client login can raise one too; they see only the resolution text the manager shares (docs/adr/0045). Never patient information.

**Client Meeting**:
Notes from a call, meeting or visit with a Client. A follow-up date adds a Task for the Senior Account Manager.

**Provider Pipeline**:
The Providers a Client asked for, from Requested through Hiring and Training to Live (linked to the real Provider) or Cancelled, with the days spent in each stage.

**Staffing Risk**:
For a Client: a Provider with upcoming clinics whom one Scribe or none has worked with, a regular Scribe whose LDA is within 60 days, or a Scribe still In Training.

**Coverage Request**:
A Client login's ask for a Scribe for a new Provider (it joins the Provider Pipeline) or for an extra clinic day. It makes a Task for the account manager; the Client sees its status (docs/adr/0046).
_Avoid_: Ticket

**Monthly Client Email**:
Last month's numbers and highlights for one Client, drafted on the 2nd, reviewed and sent by the account manager to the Client's logins (or sent by itself when the Client is set to send without review).

**Client Satisfaction**:
A Client login's 1 to 5 answer to "How happy are you with your scribe support?", asked once a quarter. The last six months' average counts towards Client Health.
_Avoid_: NPS, CSAT

**Client Wall**:
The rule that a Scribe only sees Open Shifts, Scribes, chats and direct messages of their own Clients. A Scribe's Clients come from their Home Divisions, the Sites they're trained for and the Providers they're assigned to; a Site with no Client stays open to everyone (docs/adr/0035).
_Avoid_: Tenant, site isolation
_Avoid_: Account, customer

**Business Review**:
A printable quarterly page for one Client: coverage, fill rate, time to fill, provider pulse and new scribes.
_Avoid_: QBR deck

**Coverage Commitment**:
A target coverage % for a Provider, Site or Client. Managers are told when the month as scheduled is below it.

**New Site Checklist**:
Badges, parking, EHR access and a Clinic Contact, ready before the first shift at a new Site.

**Scribe Intro**:
A short email to a Provider a week before a new regular Scribe's first shift with them.

**Saved Report**:
A report built in the Report builder (data, grouping, filters, dates), shared with every manager. It can be kept in a **Live Sheet**, a Google Sheet Roster rewrites every night.

**Utilisation**:
A Scribe's scheduled hours a week against the hours they asked for in the portal.

**Publish Lead Time**:
How many days before a Shift starts the Scribes could first see it.
**System Health**:
The senior-only page with the Data Health Check, Background Jobs, Free-Plan Limits, Settings History, the Access Review and Manager Handover.

**Data Health Check**:
A list of records missing something Roster needs (a Provider without a Division, a regular schedule without a scribe, a Site without an address), each with a link to fix it.

**Settings History**:
Who changed which setting, when, and the values before and after. **Put Back** undoes the latest change to a setting.

**Access Review**:
Once a quarter, senior managers keep or remove each manager's access.

**Manager Handover**:
Moving one manager's Divisions, open Tasks, Automation Rules and Cover When Away dates to another manager in one step.

**Job Heartbeat**:
The record of when each background job last ran. A job that misses its run alerts senior managers.

**Free-Plan Limits**:
Cloudflare's and Gmail's daily caps (database reads and writes, Worker requests, emails sent). Roster warns at 80%.

**Office Hours**:
The hours, in the organization's time zone, when every Chief Scribe hears urgent notices at once (Mon to Fri, 8 AM to 5 PM unless changed in Settings). Outside them the On-call Chief hears first (docs/adr/0047).

**On-call Chief**:
The manager who answers a Division's Call-outs and urgent notices outside Office Hours on a given evening, night or weekend day. Set on the On-call Rota. Not Standby, which is Scribes free to be called in (docs/adr/0047).
_Avoid_: Duty manager, standby chief

**On-call Rota**:
Who is the On-call Chief for each Division on each date; a date covers that evening and the night after. Coverage, On call.

**Check-in Pack**:
One Chief Scribe's last 7 days on one page for their weekly check-in with the Senior Chief Scribe: fill rate, time to fill, call-outs, late corrections, approvals waiting, overdue Tasks, Division Goals, wins and topics to raise. Leadership, Check-in pack (docs/adr/0048).

**Division Goal**:
A target for one Division on fill rate, time to fill, late time card corrections or call-outs, per week or per month. Shown on Leadership, Metrics, Today and in the Check-in Pack (docs/adr/0048).

**Regular Scribe** / **Backup Scribe**:
A Provider's Regular Scribe is the one on most of their current Weekly Patterns. The Backup Scribe is named on the regular scribe board and asked first when the regular is out; it changes nothing on the schedule (docs/adr/0048).

**End-of-day Summary**:
A Chief Scribe's short note about their day, drafted by Roster at the end of Office Hours from call-outs, gaps, check-out issues and client concerns, edited and sent to the Senior Chief Scribe (docs/adr/0048).

**New Scribe Check-in**:
A Task for the Scribe's Chief Scribe on day 1, week 1, day 30 and day 90 after their first solo Shift; its note is saved to Manager Notes (docs/adr/0048).

**Backup**:
The manager who covers a Chief Scribe automatically on their days off (a marked day off, or approved time off on their own scribe record): notifications, Call-outs, requests and the chief's Divisions. Cover When Away for set dates still works alongside it (docs/adr/0047).

**Risk Check**:
Tomorrow's Shifts that could go wrong (still open, not confirmed, a new Scribe, a Provider's first day, a Training Shift, overtime), on Today and as a 3 PM notification to each Chief Scribe.

**Call List**:
For an open or called-out Shift, the Smart Assign order with each Scribe's phone, and one tap per call for what happened (no answer, left message, declined, said yes), saved on the Shift's history.

**Shift Confirmation**:
A Scribe saying in Roster that they'll be at an upcoming Shift. It lapses if the Shift goes to someone else. Unconfirmed Shifts close at hand show on Coverage and in the Risk Check (docs/adr/0047).

## Relationships

- A **Site** has many **Providers**; a **Provider** may work at several **Sites**
- A **Weekly Pattern** generates many **Shifts**; the **Admin** edits individual **Shifts** as exceptions
- A **Shift** becomes an **Open Shift** when it has no **Scribe**, including after an approved **Drop Request**
- Any **Scribe** not **In Training** or **On Probation** can ask for any **Open Shift** or **Posted Shift**; **Site Training** only orders the **Admin**'s assign list
- A **Suggestion** becomes a real change (an LDA, a **Task**, a **Drop Request**...) only when the **Admin** approves it in the **Review Queue**
- An **Open Shift** feeds an **Announcement** and may trigger a **Provider Notice**
- A **Client** groups **Sites** and **Divisions**; a **Division** groups the **Client**'s **Providers**; a **Scribe** is assigned to one or more **Providers**, possibly across **Divisions**
- A **Scribe** belongs to the **Clients** of their **Home Divisions**, trained **Sites** and assigned **Providers**, and only meets **Scribes** of those **Clients**
- A **Business Review** and a **Coverage Commitment** can cover a **Client**
- A **Client** has **Client Concerns**, **Client Meetings**, a **Provider Pipeline** and **Staffing Risks**, which together with its coverage make its **Client Health**
- A **Chief Scribe** sends an **End-of-day Summary** and meets the **Senior Chief Scribe** with a **Check-in Pack**; their **Divisions** have **Division Goals**
