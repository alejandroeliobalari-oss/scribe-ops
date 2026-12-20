/**
 * EVE1 (docs/adr/0050): pages that share a menu entry show a row of links to each other above the
 * page, so Coverage and Open shifts, or Approvals, Suggested changes and Profile changes, read as
 * one place. Links, not tabs: each page keeps its own address, and its own tabs below.
 */
import { Link, useLocation, useNavigate } from "react-router";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { prefetchProps } from "@/routes/prefetch";
import { menuCount, menuLabel, navItemFor, type NavItem } from "@/routes/nav";
import { COUNT_WORDS, type NavCounts } from "./nav-counts";

export function MenuSections({ entry, counts, hrefFor }: { entry: NavItem; counts: NavCounts; hrefFor: (i: NavItem) => string }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const pages = [{ ...entry, sections: undefined }, ...(entry.sections ?? [])];
  if (pages.length < 2) return null;
  const here = navItemFor(pathname, search, pages);
  const row = (
    // Tablets only: phones get the menu above, and from lg the sidebar shows these pages nested under the entry (SidebarSections).
    <nav aria-label={`${menuLabel(entry)} pages`} data-print="hide" data-vt-scope className="-mx-1 mb-4 overflow-x-auto px-1 [scrollbar-width:none] max-sm:hidden lg:hidden">
      <ul className="bg-muted inline-flex min-w-max gap-0.5 rounded-control p-0.5">
        {pages.map((p) => {
          const active = here?.id === p.id;
          const n = menuCount(p, counts);
          const to = hrefFor(p);
          return (
            <li key={p.id}>
              <Link
                to={to}
                aria-current={active ? "page" : undefined}
                {...prefetchProps(to)}
                className={cn(
                  "text-muted-foreground hover:text-foreground flex h-8 items-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3 text-sm font-medium whitespace-nowrap pointer-coarse:h-10",
                  active && "bg-card text-foreground shadow-raised",
                )}
              >
                <p.icon className={cn("size-4", active && "text-brand")} aria-hidden />
                {p.label}
                {n > 0 && (
                  <span className="bg-warning/15 text-warning-foreground rounded-pill px-1.5 text-xs tabular-nums" title={`${n} ${p.count ? COUNT_WORDS[p.count] : "waiting"}`}>
                    {n > 99 ? "99+" : n}
                    <span className="sr-only"> {p.count ? COUNT_WORDS[p.count] : "waiting"}</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
  return (
    <>
      {/* Design review N3: phones get one menu instead of a sideways row that cuts labels ("Import and expo"). */}
      <div data-print="hide" className="mb-4 sm:hidden">
        <NativeSelect
          aria-label={`${menuLabel(entry)} pages`}
          className="w-full"
          value={here?.id ?? pages[0]!.id}
          onChange={(e) => {
            const p = pages.find((x) => x.id === e.target.value);
            if (p) navigate(hrefFor(p));
          }}
        >
          {pages.map((p) => {
            const n = menuCount(p, counts);
            return (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.label}
                {n > 0 ? ` (${n > 99 ? "99+" : n} ${p.count ? COUNT_WORDS[p.count] : "waiting"})` : ""}
              </NativeSelectOption>
            );
          })}
        </NativeSelect>
      </div>
      {row}
    </>
  );
}

export function SidebarSections({ entry, counts, hrefFor, onNavigate }: { entry: NavItem; counts: NavCounts; hrefFor: (i: NavItem) => string; onNavigate?: () => void }) {
  const { pathname, search } = useLocation();
  const pages = [{ ...entry, sections: undefined }, ...(entry.sections ?? [])];
  if (pages.length < 2) return null;
  const here = navItemFor(pathname, search, pages);
  if (!here) return null;
  // Only the other pages: the entry's own link above already goes to its main page.
  return (
    <nav aria-label={`${menuLabel(entry)} pages`} className="hidden lg:block">
      <ul className="my-0.5 ml-[1.1rem] space-y-px border-l pl-2">
        {pages.slice(1).map((p) => {
          const active = here.id === p.id;
          const n = menuCount(p, counts);
          const to = hrefFor(p);
          return (
            <li key={p.id}>
              <Link
                to={to}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                {...prefetchProps(to)}
                className={cn(
                  "text-muted-foreground hover:text-foreground hover:bg-accent flex h-7 items-center gap-stack rounded-control px-2 text-[13px]",
                  active && "text-foreground font-medium",
                )}
              >
                <span className="truncate">{p.label}</span>
                {n > 0 && (
                  <span className="bg-warning/15 text-warning-foreground ml-auto rounded-pill px-1.5 text-xs tabular-nums" title={`${n} ${p.count ? COUNT_WORDS[p.count] : "waiting"}`}>
                    {n > 99 ? "99+" : n}
                    <span className="sr-only"> {p.count ? COUNT_WORDS[p.count] : "waiting"}</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
