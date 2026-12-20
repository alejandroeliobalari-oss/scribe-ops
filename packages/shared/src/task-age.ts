/**
 * Task age (Ale, 2026-12-18): every open Task shows how long it has been open, and warns at
 * 24 hours and again at 48 hours. A Task due later isn't late, so it shows its age without
 * the warning until its due date comes. The 24-hour mark also reminds the Task's owner once
 * (apps/api/src/manager-ai/task-age.ts); the 48-hour reminder is the stale nudge (AI1).
 */

import { zonedTimeToUtc } from "./schedule";

export const TASK_WARN_HOURS = 24;
export const TASK_LATE_HOURS = 48;

/** 0 = fine, 1 = open 24 hours or more, 2 = open 48 hours or more. */
export type TaskAgeLevel = 0 | 1 | 2;

export interface TaskAge {
  hours: number;
  level: TaskAgeLevel;
  /** "Open 12 min", "Open 5 h", "Open 1 day 3 h", "Open 4 days". */
  label: string;
}

/** "12 min", "5 h", "1 day 3 h", "4 days". Whole units, rounded down. */
export function durationLabel(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const days = Math.floor(h / 24);
  const rest = h % 24;
  const d = `${days} day${days === 1 ? "" : "s"}`;
  return days < 3 && rest ? `${d} ${rest} h` : d;
}

/**
 * How long an open Task has been open, and its warning level. `dueDate` (YYYY-MM-DD) after
 * `today` holds the warning back: the Task is waiting for its date.
 */
export function taskAge(createdAt: string, now: Date, dueDate?: string | null, today?: string): TaskAge {
  const ms = now.getTime() - Date.parse(createdAt);
  const hours = Math.max(0, ms / 3_600_000);
  const waiting = !!dueDate && !!today && dueDate > today;
  const level: TaskAgeLevel = waiting ? 0 : hours >= TASK_LATE_HOURS ? 2 : hours >= TASK_WARN_HOURS ? 1 : 0;
  return { hours, level, label: `Open ${durationLabel(ms)}` };
}

// ---------------------------------------------------------------------------
// Deadlines (Ale, 2026-12-18): a Task's due date, with an optional time, warns as it nears and
// once it passes. Times are wall-clock in the organization's time zone; a date with no time is
// due by the end of that day.

/** Before a timed deadline, how long ahead the "due soon" reminder goes out. */
export const DEADLINE_SOON_HOURS = 2;
/** A date-only deadline's "due today" reminder goes out at this hour on the day. */
export const DEADLINE_MORNING_HOUR = 8;

/** The deadline instant (ms): dueDate at dueTime, or the end of dueDate, in `timeZone`. */
export function taskDeadline(dueDate: string, dueTime: string | null | undefined, timeZone: string): number {
  if (dueTime) return Date.parse(zonedTimeToUtc(dueDate, dueTime, timeZone));
  return Date.parse(zonedTimeToUtc(dueDate, "23:59", timeZone)) + 59_999;
}

/** "15:00" → "3:00 PM", "09:30" → "9:30 AM" (docs/design/words.md: 12-hour with AM and PM). */
export function clock12(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3, 5)}\u00a0${h < 12 ? "AM" : "PM"}`;
}

/** 0 = later, 1 = due today (or within a day of a timed deadline), 2 = overdue. */
export type DeadlineLevel = 0 | 1 | 2;

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * The deadline chip: "Overdue 3 h", "Overdue 2 days", "Due today", "Due 3:00 PM · in 2 h",
 * "Due tomorrow 9:00 AM", "Due Friday", "Due Dec 30". `today` is the org's date.
 */
export function deadlineChip(dueDate: string, dueTime: string | null | undefined, now: Date, today: string, timeZone: string): { label: string; level: DeadlineLevel } {
  const at = taskDeadline(dueDate, dueTime, timeZone);
  const left = at - now.getTime();
  const time = dueTime ? ` ${clock12(dueTime)}` : "";
  if (left < 0) {
    // Date-only: whole days late. Timed: how long since the deadline.
    const late = dueTime ? durationLabel(-left) : (() => {
      const d = Math.max(1, dayDiff(dueDate, today));
      return `${d} day${d === 1 ? "" : "s"}`;
    })();
    return { label: `Overdue ${late}`, level: 2 };
  }
  const d = dayDiff(today, dueDate);
  if (d === 0) return { label: dueTime ? `Due${time} · in ${durationLabel(left)}` : "Due today", level: 1 };
  if (d === 1) return { label: `Due tomorrow${time}`, level: dueTime && left < 24 * 3_600_000 ? 1 : 0 };
  const date = new Date(`${dueDate}T12:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = d < 7 ? { weekday: "long", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" };
  return { label: `Due ${date.toLocaleDateString("en-US", opts)}${time}`, level: 0 };
}

/**
 * Which deadline reminder is due now: 1 = "due soon" (2 hours before a timed deadline, or
 * 8 AM on the day of a date-only one), 2 = overdue (within a day of passing; older ones were
 * missed and aren't sent late), 0 = none. `orgHourNow` is the hour in the org's time zone.
 */
export function deadlineReminder(dueDate: string, dueTime: string | null | undefined, now: Date, today: string, orgHourNow: number, timeZone: string): 0 | 1 | 2 {
  const left = taskDeadline(dueDate, dueTime, timeZone) - now.getTime();
  if (left < 0) return -left <= 24 * 3_600_000 ? 2 : 0;
  if (dueTime) return left <= DEADLINE_SOON_HOURS * 3_600_000 ? 1 : 0;
  return dueDate === today && orgHourNow >= DEADLINE_MORNING_HOUR ? 1 : 0;
}
