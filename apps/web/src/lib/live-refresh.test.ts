import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BURST_MS, HIDDEN_MS, createLiveRefresh } from "./live-refresh";

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  let listener = () => {};
  const doc = { hidden: false, addEventListener: (_: string, l: () => void) => (listener = l), removeEventListener: () => (listener = () => {}) };
  const calls: Record<string, number> = {};
  const stops: (() => void)[] = [];
  /** A list on screen; counts how often it's fetched. */
  const show = (...queryKey: string[]) => {
    const name = queryKey.join("/");
    calls[name] = 0;
    qc.setQueryData(queryKey, 0);
    stops.push(new QueryObserver(qc, { queryKey, queryFn: async () => ++calls[name]! }).subscribe(() => {}));
  };
  const refresh = createLiveRefresh(qc, doc as unknown as Document);
  const hide = (hidden: boolean) => {
    doc.hidden = hidden;
    listener();
  };
  return { refresh, calls, show, hide, end: () => (refresh.stop(), stops.forEach((s) => s()), qc.clear()) };
}

describe("live refresh", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    vi.useFakeTimers();
    t = setup();
  });
  afterEach(() => {
    t.end();
    vi.useRealTimers();
  });

  it("refetches a single change at once, and only once", async () => {
    t.show("shift", "week");
    t.show("site");
    const done = vi.fn();
    t.refresh.changed("shift", done);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls).toEqual({ "shift/week": 1, site: 0 });
    expect(done).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(BURST_MS * 3);
    expect(t.calls["shift/week"]).toBe(1);
  });

  it("fetches a burst of 20 changes twice, ending with the last one, and runs every callback", async () => {
    t.show("shift", "week");
    const done = vi.fn();
    for (let i = 0; i < 20; i++) {
      t.refresh.changed("shift", done);
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(BURST_MS * 3);
    expect(t.calls["shift/week"]).toBe(2);
    expect(done).toHaveBeenCalledTimes(20);
  });

  it("keeps updating during a long run of changes", async () => {
    t.show("shift", "week");
    for (let i = 0; i < 20; i++) {
      t.refresh.changed("shift");
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(t.calls["shift/week"]).toBeGreaterThanOrEqual(4);
  });

  it("a hidden tab waits, then catches up once when it's shown", async () => {
    t.show("shift", "week");
    t.show("site");
    t.hide(true);
    for (let i = 0; i < 5; i++) {
      t.refresh.changed("shift");
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(t.calls["shift/week"]).toBe(0);
    t.hide(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls).toEqual({ "shift/week": 1, site: 0 });
    t.hide(true);
    t.hide(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls["shift/week"]).toBe(1);
  });

  it("a change waiting at the end of a burst isn't lost when the tab is hidden first", async () => {
    t.show("shift", "week");
    t.refresh.changed("shift");
    t.refresh.changed("shift");
    t.hide(true);
    await vi.advanceTimersByTimeAsync(BURST_MS * 2);
    expect(t.calls["shift/week"]).toBe(1);
    t.hide(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls["shift/week"]).toBe(2);
  });

  it("a hidden tab still loads notifications, and the title counts once a minute", async () => {
    t.show("notification", "mine");
    t.show("shift", "today", "all");
    t.show("shift", "week");
    t.show("suggestion", "count");
    t.hide(true);
    t.refresh.changed("notification");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls["notification/mine"]).toBe(1);
    for (let i = 0; i < 10; i++) t.refresh.changed("shift");
    await vi.advanceTimersByTimeAsync(HIDDEN_MS + 1);
    expect(t.calls["shift/today/all"]).toBe(1);
    expect(t.calls["shift/week"]).toBe(0);
    expect(t.calls["suggestion/count"]).toBe(0);
  });
});
