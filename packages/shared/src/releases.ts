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
    id: "2026-12-17.6",
    title: "Smarter publishing and planning",
    items: [
      { for: "managers", text: "Before you publish, a check lists double bookings, time off, untrained sites, overtime and do-not-pair across the drafts." },
      { for: "scribes", text: "When the schedule is published, you get one notice with only what changed for you." },
      { for: "managers", text: "Calendar > Planning: regular schedules at risk, a replacement for each schedule of a scribe who is leaving, and one-off shifts that could become regular." },
      { for: "managers", text: "Add a note to any day, keep a daily ops log per Division, and see a whole year of coverage in Calendar > Year." },
      { for: "everyone", text: "Shifts can be virtual (remote): no site travel and no clock-in location check." },
    ],
  },
  {
    id: "2026-12-17.5",
    title: "Type a change, and simple rules",
    items: [
      { for: "managers", text: "Type a change in Search, like “Give Sam's Tuesday shifts to Jordan”. It shows up in Review for you to approve." },
      { for: "managers", text: "When a provider emails a new regular schedule, the assistant suggests the change in Review." },
      { for: "managers", text: "Tasks about a shift close on their own once the shift is filled or cancelled." },
      { for: "managers", text: "Set simple rules in Settings, like telling a scribe's Chief Scribe when they go On Probation." },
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
      { for: "managers", text: "Metrics compares Divisions, shows coverage per provider, call-out patterns, overtime and incentive spend, headcount and hours saved." },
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
      { for: "managers", text: "Settings > Features lets you try new features with one Division before everyone." },
      { for: "managers", text: "Settings > Security: how long records are kept, error alerts, a download of your data, and an Activity Log export for audits." },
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
