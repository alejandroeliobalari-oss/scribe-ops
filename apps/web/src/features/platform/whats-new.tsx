/**
 * Owned by workstream 1 (platform); reshaped in UI round 3 (W9). What's new (PLA6,
 * docs/adr/0016): after a release, a slim banner at the top of the page says what changed for this
 * person (managers or scribes), once. It never covers the page (POR3): it sits above the header,
 * opens to show the notes, and closes for good with the X or Got it. A scribe's first sign-in gets
 * the tour instead, and the notes from before they joined are marked seen (PRT17). Notes live in
 * packages/shared/src/releases.ts.
 */
import { useState } from "react";
import { ChevronDown, Sparkles, X } from "lucide-react";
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
  const [releases, setReleases] = useState(() => {
    if (!on) return [];
    // PRT17: a scribe's first visit shows the portal tour; old release notes would only stack behind it.
    if (audience === "scribes" && tourPending()) {
      const latest = latestReleaseId();
      try {
        if (latest) localStorage.setItem(key(me.userId), latest);
      } catch {
        /* storage blocked */
      }
      return [];
    }
    return unseenReleases(audience, localStorage.getItem(key(me.userId)));
  });
  const [open, setOpen] = useState(false);
  if (!on || !releases.length) return null;
  const close = () => {
    const latest = latestReleaseId();
    if (latest) localStorage.setItem(key(me.userId), latest);
    setReleases([]);
  };
  const count = releases.reduce((n, r) => n + r.items.length, 0);
  return (
    <aside aria-labelledby="whats-new-title" className="bg-muted/60 border-b pt-[env(safe-area-inset-top)]" onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="mx-auto flex max-w-page items-center gap-stack px-4 py-1.5">
        <Sparkles className="text-brand size-4 shrink-0" aria-hidden />
        <h2 id="whats-new-title" className="min-w-0 flex-1 truncate text-sm font-medium">
          What's new in Roster
          <span className="text-muted-foreground font-normal"> · {count === 1 ? "1 change" : `${count} changes`}</span>
        </h2>
        <Button size="sm" variant="ghost" aria-expanded={open} aria-controls="whats-new-notes" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Show"}
          <ChevronDown className={open ? "rotate-180 transition-transform duration-fast" : "transition-transform duration-fast"} aria-hidden />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close what's new" onClick={close}>
          <X />
        </Button>
      </div>
      {open && (
        <div id="whats-new-notes" className="mx-auto max-w-page px-4 pb-3">
          <div className="max-w-reading space-y-3">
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
            <Button size="sm" onClick={close}>
              Got it
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
}
