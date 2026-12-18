import { AsyncLocalStorage } from "node:async_hooks";
/**
 * The person whose request is running (UI round 3 MOT5). requireUser/requireManager set it, so
 * every emitLive in a route says who made the change without each call passing it.
 */
export const liveActor = new AsyncLocalStorage<{ id: string; initials: string }>();

/** "Drew Patel" -> "DP"; one name -> its first two letters. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}
