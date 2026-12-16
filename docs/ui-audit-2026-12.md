# Roster UI audit, December 2026

An audit of every screen in `apps/web` (admin and scribe views, login, public booking page) at desktop (1360px) and phone (390px) widths, and the fixes made. The Kumo-based look stays; the work is usability, accessibility, consistency, copy and states.

## Foundation (theme and global CSS)

1. Muted text darkened from 55.6% to 50% lightness so 12 to 13px helper text passes WCAG AA (about 4.2:1 before, 5.3:1 after).
2. Hairline border one step darker so cards hold their edge on the canvas.
3. `color-scheme` set per theme so date and time pickers, scrollbars and form controls match light and dark mode.
4. Pointer cursor restored on buttons, switches and clickable labels (Tailwind v4 removed it).
5. `prefers-reduced-motion` turns off spinners, pulses, dialog and toast animations.
6. Page scroll is locked while a dialog is open (native `<dialog>` doesn't do this).
7. Dialog backdrop fades in instead of snapping.
8. `scrollbar-gutter: stable` stops the layout jumping sideways between short and long pages.
9. Headings use balanced wrapping and paragraphs avoid one-word last lines.
10. Text selection uses the action blue.
11. Tap highlight removed and double-tap zoom delay removed on touch controls.
12. Date and time inputs use tabular figures so digits line up.
13. New `info` color token (used for request counts and "Requested" states) in both themes.

## Shared components

14. Button: new `loading` state with a spinner that keeps the label, sets `aria-busy`, and blocks double submits.
15. Button: `icon-sm` size replaces scattered `size-7` overrides, so small icon buttons are a consistent 32px.
16. Button: subtle press feedback.
17. Select: height matches inputs and buttons (36px, was 32px), so filter rows line up.
18. Select: long option text truncates instead of running under the chevron; dark-mode option backgrounds fixed.
19. Alert: only error alerts interrupt screen readers; the no-patient-info notice is no longer announced on every render.
20. Alert: new `info` variant; error alerts get a tinted background and border.
21. Badge: new `info` variant.
22. Tabs: arrow keys, Home and End move between tabs, with roving focus and tab/panel linking (WAI-ARIA pattern).
23. Tabs: list scrolls instead of overflowing on narrow screens.
24. Dialog: becomes a bottom sheet on phones, scrolls inside long forms, respects the home-indicator safe area.
25. Dialog: focus returns to the button that opened it.
26. Dialog: close button is a 32px target with hover state.
27. Skeleton: announced once as "Loading" to screen readers.
28. Textarea: resizes vertically only.
29. Label: dims when its control is disabled.
30. Switch: thumb has a shadow so it reads in both themes.
31. Toggle group: pressed items have a hover state; disabled items look disabled.
32. Table: tabular figures so numbers line up.
33. New `EmptyState`: icon, what's missing, and the next step.
34. New `QueryError`: says what failed and offers Try again (every list had a dead-end error or none).
35. New toast notifications for confirmations ("Shift claimed. It's on My Shifts now."), announced to screen readers, dismissable, placed above the phone tab bar.
36. New in-app confirm dialog replaces all seven `window.confirm` calls: styled, names the action on its button ("Delete site", not "OK"), and works the same in the installed app.
37. `PageHeader`: stronger page title (20px semibold), description capped at a readable line length, actions drop below the title on phones instead of squeezing it.
38. `PageHeader` sets the window title ("Calendar · Roster"), so tabs, history and the installed app's window are named.
39. New `SectionHeader` for headings inside a page, so pages no longer have two h1s.
40. Shared time zone list with plain names ("Eastern time") for Sites and Settings.

## App shell and navigation

41. Desktop sidebar is sticky, so Sign out and Settings stay in view on long pages.
42. Sidebar grouped by job: daily work, People and places, Outreach, Reports, with Settings pinned at the bottom.
43. Account block shows initials, full email on hover, and an icon Sign out button.
44. Skip to content link for keyboard users.
45. Focus moves to the new page and scroll resets on every navigation.
46. Phone tab bar trimmed from 11 scrolling items (Metrics and Settings were off-screen) to 4 plus More.
47. More sheet on phones lists the remaining pages, account details and Sign out.
48. Short tab labels on phones ("Open", "Docs") so nothing wraps onto two lines.
49. Phone tab targets are at least 56px tall.
50. Pending review count shows as a dot on the phone Review tab.
51. Review count badge reads "3 waiting for review" to screen readers.
52. Phone header is sticky with a translucent background; the wordmark is sized for the 56px bar.
53. Sign out clears every cached list, so the next person on a shared device sees none of the last person's data.
54. Main content padding clears the tab bar and the safe area.
55. Pages load on first visit (route code splitting), which removed the build's oversized-bundle warning.
56. Loading screen shows the Roster wordmark instead of a stray grey bar.
57. If the API can't be reached, the app says so with Try again instead of dropping you on the login page.

## Login

58. Copy no longer says "ScribeAmerica Google account" (any invited Google account can sign in now).
59. Google "G" mark on the sign-in button, per Google's guidelines; button shows "Opening Google…" once pressed.
60. Error messages say what happened and what to do next, with an icon, and are announced.
61. Page has a real h1 and a one-line description of the app.
62. Dev login has a loading state and an email-typed field.

## Calendar

63. Previous and Next buttons say "Previous week" or "Previous day" to screen readers, with keyboard hints.
64. Keyboard shortcuts: T for today, arrow keys for previous and next (ignored while typing or in a dialog).
65. Date range heading is announced when it changes.
66. Clear filters button appears when any filter is on; the summary says "(filtered)".
67. Inactive scribes are left out of the scribe filter.
68. Summary line highlights the open count in amber and uses plain commas instead of dot separators.
69. Shift chips get a colored left edge: green assigned, amber open, dashed grey cancelled.
70. Cancelled shifts no longer drop to 60% opacity (which failed contrast); they use a muted dashed style.
71. Each shift chip has a full spoken label (time, provider, site, scribe or open).
72. Today is marked `aria-current="date"`.
73. Day headers have a visible focus ring and say they open the day view.
74. Add-shift buttons are larger targets with hover background.
75. Empty days on phones show a one-line "No shifts" instead of a tall blank box.
76. The grid dims while the next week loads, instead of showing stale shifts silently.
77. Day view shows the scribe on phones (it was hidden) and shows "No scribe" in amber.
78. Day view site headers show a shift count.
79. Day view empty state offers Add shift.
80. Load errors offer Try again.

## Shift and pattern dialogs

81. Date takes the full width on phones, start and end sit side by side.
82. Save shows progress, and each action confirms with a toast ("Shift cancelled", "Shift restored").
83. Delete confirm button says "Delete this shift", resets when focus leaves, and the first Delete is red.
84. Notes placeholder no longer repeats the patient-information warning right below it.
85. Weekday picker in the pattern dialog fills the width on phones.
86. Overnight hint also appears when start and end are equal.
87. Generate button says "Generate shifts now", shows progress, and explains itself on hover.
88. Patterns list explains the generation window from the shared constant instead of a hard-coded "8 weeks".
89. Patterns table headers have scopes and the actions column has a hidden label.
90. Pattern delete confirm says "Delete pattern" and shows progress.
91. Patterns empty state explains what a pattern does.

## Open Shifts (admin)

92. Section heading renamed "Shifts to fill" so it no longer repeats the page title.
93. A hint explains why Announce is disabled until shifts are ticked.
94. The announcement composer scrolls into view when it opens.
95. "0 requests" badge replaced with quiet "No requests yet" text.
96. Fill Mode select names its shift for screen readers.
97. Request times show "asked 2 h ago" with the full date on hover, instead of a long locale string.
98. Assign button names the scribe ("Assign Sam").
99. Only the clicked Approve, Deny, Assign or Decline button shows progress; the others stay usable.
100. Approvals confirm with a toast.
101. Ticked rows get a light highlight.
102. Drop Requests section explains that approving opens the shift.
103. Empty and error states.
104. Announcement text is set in the body font at a readable size with a character count.

## Scribe views

105. My Shifts says "Nothing in the next 7 days" instead of "0 hours", and uses "1 hour" correctly.
106. Day headings are sentence case instead of small all-caps.
107. Empty state links straight to Open Shifts.
108. Unlinked accounts are told which email to give their admin.
109. Open Shifts description explains requesting versus First to claim.
110. Request, claim and withdraw buttons show progress on the clicked row only, and confirm with a toast.
111. "Not picked" explains itself on hover.
112. Drop request form focuses the reason box, shows progress, and confirms with a toast that says whether it was a call-out.
113. Provider docs empty state explains when documents appear.

## Directories (Scribes, Providers, Sites)

114. Table rows can be opened from the keyboard (Tab, then Enter or Space), with a focus ring.
115. Search boxes are labelled, are search fields, and Escape clears them.
116. Result counts ("6 of 6 scribes") are shown and announced as you filter.
117. "No matches" states offer Clear search.
118. Missing emails are shown in amber so gaps stand out.
119. Columns hide by width (phone shows name, training, LDA) instead of truncating the LDA column off the edge.
120. Scribes without an LDA show "None set" instead of a blank cell; LDA header expands on hover.
121. The editor scrolls into view on phones and tablets when you pick someone.
122. Escape closes the editor; the editor has a Cancel button.
123. Field hints sit under the field instead of inside long labels.
124. Saves show progress and confirm with a toast; the tiny inline "Saved" text is gone.
125. Site Training checkboxes highlight when ticked, roll back if the save fails, and confirm with a toast.
126. Native checkboxes replaced with the shared Checkbox everywhere.
127. Table and editor align to the top instead of stretching to equal height.
128. Provider site filter uses the shared select.
129. Sites: add field is labelled, disabled when empty, shows progress, and confirms with a next step.
130. Sites: time zones show as "Eastern time" instead of "America/New_York".
131. Sites: delete explains why a site can't be deleted and what to do.
132. Document delete and upload show progress and confirm; upload explains why it's disabled until the box is ticked.

## Review, Tasks, Meetings, Settings, Metrics, Booking page

133. Assistant settings appeared twice (Review and Settings); now only in Settings, with a link from Review.
134. "Connect it in Settings" is now a real link.
135. Review and Tasks tabs use the shared keyboard-accessible Tabs.
136. Each suggestion says "If you approve:" before what will happen.
137. Low-confidence suggestions get an amber edge.
138. Suggestion errors are plain sentences instead of raw codes.
139. Check inbox now shows progress and reports what it found in a toast.
140. Leaving soon window buttons no longer wrap in the narrow column.
141. LDA Requests: "Write in Gmail" and "Send all now" say what they do; missing emails are flagged.
142. Tasks: new-task row wraps on phones, fields are labelled, the due date can't be in the past.
143. Tasks: Escape collapses the details box; dismissed tasks aren't struck through (only done ones are).
144. Tasks: deleting asks first.
145. Meetings: confirm and done actions confirm with toasts; the copied state resets.
146. Settings: page description added.
147. Settings: Booking Link days use the shared toggle group; empty days and bad hours are explained inline.
148. Settings: time zone is a picker instead of free text.
149. Settings: switches are labelled and described by their own text.
150. Settings: assistant schedule fields are disabled when automatic LDA Requests are off.
151. Settings: recent email times are short ("Dec 16, 1:00 PM").
152. Metrics: range presets are a segmented control; date fields match input height.
153. Metrics: the chart has 50% and 100% guides and value labels.
154. Metrics: the hidden data table has headers and covered counts.
155. Metrics: tiles dim while a new range loads, with "Updating…".
156. Metrics: rows with zero automation are muted; the leaving-soon summary doesn't say "0 scribes leaving" next to "Nobody is leaving".
157. Booking page: time slots are larger targets in a grid with focus rings, grouped per day for screen readers.
158. Booking page: copy says to reply to the email instead of "ask your manager", per the glossary.
159. Booking page: sticky Book bar respects the safe area; the picked time is announced.

## Checks

`pnpm typecheck`, `pnpm test` (66 tests) and `vite build` pass. Screens were checked with Playwright at 1360px and 390px as Admin and Scribe.

## Not changed, worth a look later

- The main JavaScript bundle is still about 480 KB before gzip (React, React Query, Zod, shared schemas).
- Templates and the Sheets page (from main) got the shared fixes (confirm dialogs, buttons, selects) but no layout changes.
- A visual identity beyond Kumo was offered as a separate decision.
