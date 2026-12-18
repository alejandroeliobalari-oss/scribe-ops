/**
 * Task age (Ale, 2026-12-18): every open Task shows how long it has been open, and warns at
 * 24 hours and again at 48 hours. A Task due later isn't late, so it shows its age without
 * the warning until its due date comes. The 24-hour mark also reminds the Task's owner once
 * (apps/api/src/manager-ai/task-age.ts); the 48-hour reminder is the stale nudge (AI1).
 */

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
