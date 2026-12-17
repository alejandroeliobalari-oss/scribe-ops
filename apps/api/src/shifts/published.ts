/**
 * Draft schedules (docs/adr/0013). Owned by workstream 3: Calendar and scheduling.
 *
 * A Shift is a draft until published. Drafts are for managers only: every query that shows
 * Shifts to Scribes, lists Open Shifts, sends notifications or automatic emails must add
 * published(). Draft Shifts raise no domain events; schedule.published fires when they go out.
 */
import { eq } from "drizzle-orm";
import { schema } from "../db/client";

/** WHERE condition: only Shifts Scribes may see. */
export const published = (t: typeof schema.shifts = schema.shifts) => eq(t.draft, false);

/** Whether a Shift on this Site-local date starts as a draft, given the org's publishedThrough. */
export const startsAsDraft = (date: string, publishedThrough: string | null) => publishedThrough !== null && date > publishedThrough;
