/**
 * Owned by workstream 1 (platform). What's new (PLA6, docs/adr/0016): after a release, a small
 * panel lists what changed for this person (managers or scribes), once. Behind the "What's new
 * panel" Feature Flag. Notes live in packages/shared/src/releases.ts.
 */
import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { latestReleaseId, unseenReleases } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { tourPending } from "@/portal/tour";

const key = (userId: string) => `roster:whats-new-seen:${userId}`;

export function WhatsNew() {
  const me = useMe();
  const on = useFlag("whats_new");
  const audience = me.role === "scribe" ? "scribes" : "managers";
  const [releases, setReleases] = useState(() =>
    // A scribe's first visit shows the portal tour; one pop-up at a time.
    on && !(audience === "scribes" && tourPending()) ? unseenReleases(audience, localStorage.getItem(key(me.userId))) : [],
  );
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (releases.length) heading.current?.focus({ preventScroll: true });
  }, [releases.length]);
  if (!on || !releases.length) return null;
  const close = () => {
    const latest = latestReleaseId();
    if (latest) localStorage.setItem(key(me.userId), latest);
    setReleases([]);
  };
  return (
    <aside
      aria-labelledby="whats-new-title"
      className="bg-card fixed inset-x-4 bottom-20 z-dialog max-h-[calc(100svh-7rem)] overflow-y-auto md:inset-x-auto md:right-4 md:w-96 rounded-card border p-4 shadow-modal md:bottom-4"
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <div className="flex items-start justify-between gap-stack">
        <h2 id="whats-new-title" ref={heading} tabIndex={-1} className="flex items-center gap-stack text-title-card font-semibold outline-none">
          <Sparkles className="text-link size-4" aria-hidden /> What's new in Roster
        </h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close what's new" onClick={close}>
          <X />
        </Button>
      </div>
      <div className="mt-2 max-h-72 space-y-3 overflow-y-auto" tabIndex={0} role="region" aria-label="Release notes">
        {releases.map((r) => (
          <section key={r.id} aria-label={r.title}>
            <p className="text-muted-foreground text-xs">{r.title}</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
              {r.items.map((i) => (
                <li key={i.text}>{i.text}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Button className="mt-3 w-full" size="sm" onClick={close}>Got it</Button>
    </aside>
  );
}
