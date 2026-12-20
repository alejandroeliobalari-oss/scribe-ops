/**
 * Switch user (built on View as, ADM5, docs/adr/0021): a dev tool, on local and staging only, that
 * lets a Senior Chief Scribe or Senior Account Manager use Roster as anyone with a sign-in, to see
 * and try each role without signing out. It lives in the account menu of every shell: you first,
 * then everyone else by user type, each with a role badge and a check on whoever you are now.
 * Picking yourself goes back to your own account. Changes save as that person; the Activity Log
 * names you too. This tab only.
 *
 * Checked first (standing rule): React Bits Pro has no switch-user part, only whole demo screens
 * (app-shell-7, app-sidebar-3, navbar-3 workspace switchers), so this uses the kit's Badge, Menu
 * items and the account menu's own rows, which already carry the Pro styles.
 */
import { Check } from "lucide-react";
import type { Role, ViewAsTarget } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { startViewAs, stopViewAs, useViewAsTargets } from "./api";

/** Every user type, in the order of the org: managers first, then the people outside the team. */
export const USER_TYPES: { role: Role; label: string }[] = [
  { role: "account_manager", label: "Senior Account Manager" },
  { role: "senior_chief", label: "Senior Chief" },
  { role: "chief_scribe", label: "Chief Scribe" },
  { role: "scribe", label: "Scribe" },
  { role: "client", label: "Client" },
  { role: "provider", label: "Provider team" },
];
export const typeOrder = (role: string) => USER_TYPES.findIndex((t) => t.role === role);
const shortLabel = (role: string, fallback: string) => USER_TYPES.find((t) => t.role === role)?.label ?? fallback;

export const SWITCH_USER_HINT = "Switch user (local and staging only), to see each role";

/** You first, then everyone else by user type and name. `current` is who this tab is now. */
function useSwitchUsers() {
  const me = useMe();
  const on = !!me.userSwitcher;
  const targets = useViewAsTargets(on);
  const people = [...(targets.data ?? [])].sort((a, b) => Number(!!b.you) - Number(!!a.you) || typeOrder(a.role) - typeOrder(b.role) || a.name.localeCompare(b.name));
  const pick = (t: ViewAsTarget) => {
    if (t.userId === me.userId) return;
    if (t.you) stopViewAs();
    else void startViewAs(t.userId, t.role);
  };
  return { on, people, current: me.userId, pick, loading: targets.isPending };
}

function RoleBadge({ person, current }: { person: ViewAsTarget; current: boolean }) {
  return (
    <Badge variant={current ? "brand" : "outline"} className="rounded-pill">
      {shortLabel(person.role, person.roleLabel)}
    </Badge>
  );
}

/** For a kit Menu (scribe portal, client and provider headers): a label, then one item per person. */
export function SwitchUserMenuItems() {
  const { on, people, current, pick } = useSwitchUsers();
  if (!on || people.length === 0) return null;
  return (
    <>
      <MenuSeparator />
      <MenuLabel>{SWITCH_USER_HINT}</MenuLabel>
      <div className="max-h-72 overflow-y-auto">
        {people.map((p) => (
          <MenuItem key={p.userId} onSelect={() => pick(p)}>
            <span className="flex items-center gap-stack">
              <span className="flex-1 truncate">{p.name}</span>
              <RoleBadge person={p} current={p.userId === current} />
              <Check className={cn("size-4 shrink-0", p.userId !== current && "invisible")} aria-label={p.userId === current ? "Current" : undefined} />
            </span>
          </MenuItem>
        ))}
      </div>
    </>
  );
}

/** For the admin account menu (a dialog): the same list as buttons. */
export function SwitchUserList() {
  const { on, people, current, pick, loading } = useSwitchUsers();
  if (!on) return null;
  return (
    <section aria-labelledby="switch-user" className="-mx-2 border-t pt-2">
      <h3 id="switch-user" className="text-muted-foreground px-2 pb-1 text-xs">
        {SWITCH_USER_HINT}
      </h3>
      {loading && <p className="text-muted-foreground px-2 py-2 text-sm">Loading…</p>}
      <ul className="max-h-72 overflow-y-auto">
        {people.map((p) => {
          const now = p.userId === current;
          return (
            <li key={p.userId}>
              <button
                type="button"
                aria-current={now || undefined}
                onClick={() => pick(p)}
                className="hover:bg-accent flex min-h-10 w-full items-center gap-stack rounded-control px-2 text-left text-sm pointer-coarse:min-h-touch"
              >
                <span className="flex-1 truncate">{p.name}</span>
                <RoleBadge person={p} current={now} />
                <Check className={cn("text-foreground size-4 shrink-0", !now && "invisible")} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Client and provider headers have no account menu: a small "Switch user" menu, local and staging only. */
export function SwitchUserMenu() {
  const me = useMe();
  if (!me.userSwitcher) return null;
  return (
    <Menu label="Switch user" trigger={<>Switch user</>} triggerClassName="border-transparent">
      <MenuLabel>
        <span className="text-foreground block truncate text-sm">{me.name}</span>
      </MenuLabel>
      <SwitchUserMenuItems />
    </Menu>
  );
}
