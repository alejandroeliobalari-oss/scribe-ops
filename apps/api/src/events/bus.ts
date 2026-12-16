import type { DomainEvent } from "@scribe-ops/shared";
import type { Bindings } from "../env";

/**
 * In-process domain event bus. Modules that change Shifts publish events;
 * other modules (e.g. email automation) subscribe in src/events/subscribers.ts.
 * Handlers run after the response via waitUntil, so a failing handler never
 * fails the request that caused it.
 */
export interface EventContext {
  env: Bindings;
  orgId: string;
}
type Handler<T extends DomainEvent["type"]> = (
  event: Extract<DomainEvent, { type: T }>,
  ctx: EventContext,
) => Promise<void>;

// Stored loosely; subscribe() and publish() keep the public types exact.
type AnyHandler = (e: DomainEvent, ctx: EventContext) => Promise<void>;
const handlers = new Map<DomainEvent["type"], AnyHandler[]>();

export function subscribe<T extends DomainEvent["type"]>(type: T, handler: Handler<T>): void {
  const list = handlers.get(type) ?? [];
  list.push(handler as AnyHandler);
  handlers.set(type, list);
}

export function publish(
  exec: { waitUntil(p: Promise<unknown>): void },
  ctx: EventContext,
  event: DomainEvent,
): void {
  for (const h of handlers.get(event.type) ?? []) {
    exec.waitUntil(
      h(event, ctx).catch((err) => console.error(`handler for ${event.type} failed`, err)),
    );
  }
}

/** Test helper. */
export function _resetHandlers(): void {
  handlers.clear();
}
