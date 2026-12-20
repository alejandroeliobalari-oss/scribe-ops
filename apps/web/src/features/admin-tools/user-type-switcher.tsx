/**
 * User type switcher (built on View as, ADM5): a Senior Chief Scribe or Senior Account Manager jumps
 * between the user types to use each one's version of Roster without signing out. Picking a type
 * views as the person last picked for it (else the first by name); a second list picks someone
 * else of that type. Changes save as that person; the Activity Log names you too. This tab only (docs/adr/0021).
 *
 * Checked first (standing rule): React Bits Pro has no switcher part, only whole demo screens
 * (app-shell-11 "environment switcher and banner", navbar-3 "workspace switcher"), so this uses the
 * kit's ToggleGroup pills and NativeSelect, which already carry the Pro styles.
 */
import { Check } from "lucide-react";
import { ROLE_LABELS, type Role, type ViewAsTarget } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/auth";
import { lastViewedByType, startViewAs, stopViewAs, useViewAsTargets } from "./api";

/** Every user type, in the order of the org: managers first, then the people outside the team. */
export const USER_TYPES: { role: Role; label: string; sees: string }[] = [
  { role: "account_manager", label: "Senior Account Manager", sees: "Everything, all clients" },
  { role: "senior_chief", label: "Senior Chief", sees: "Their assigned clients" },
  { role: "chief_scribe", label: "Chief Scribe", sees: "Scheduling in their divisions" },
  { role: "scribe", label: "Scribe", sees: "The scribe portal" },
  { role: "client", label: "Client", sees: "Their client's metrics" },
  { role: "provider", label: "Provider team", sees: "Their providers' schedule" },
];

export function useUserTypes(enabled = true) {
  const targets = useViewAsTargets(enabled);
  const byType = new Map<string, ViewAsTarget[]>();
  for (const t of targets.data ?? []) byType.set(t.role, [...(byType.get(t.role) ?? []), t]);
  /** Starts viewing as someone of this type: the last one picked, else the first by name. */
  const viewType = (role: Role) => {
    const people = byType.get(role) ?? [];
    const last = lastViewedByType()[role];
    const who = people.find((p) => p.userId === last) ?? people[0];
    if (who) void startViewAs(who.userId, role);
  };
  return { targets, byType, viewType };
}

/** One pill per user type; a type nobody has a sign-in for is greyed out. */
export function UserTypePills({ current, className }: { current?: Role; className?: string }) {
  const { targets, byType, viewType } = useUserTypes();
  return (
    <ToggleGroup variant="pills" aria-label="See Roster as" className={className}>
      {USER_TYPES.map((t) => {
        const count = byType.get(t.role)?.length ?? 0;
        const none = !targets.isPending && count === 0;
        return (
          <ToggleGroupItem
            key={t.role}
            pressed={current === t.role}
            disabled={targets.isPending || none}
            title={none ? `No one else with a sign-in is a ${t.label} yet` : t.sees}
            onClick={() => current !== t.role && viewType(t.role)}
          >
            {t.label}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/**
 * The account menu's switcher: you, then one person per user type (the one last picked, else the
 * first by name), each with a user type chip and a check on whoever Roster is showing now.
 * One click switches; your own row goes back to your account. Types nobody has a sign-in for are left out.
 */
export function UserSwitchList({ className }: { className?: string }) {
  const me = useMe();
  const { targets, byType } = useUserTypes();
  const viewing = !!me.viewAsBy;
  const last = lastViewedByType();
  const rows: { userId: string; name: string; chip: string; role?: Role; self?: boolean }[] = [
    viewing
      ? { userId: me.viewAsBy!.userId, name: me.viewAsBy!.name, chip: "You", self: true }
      : { userId: me.userId, name: me.name, chip: ROLE_LABELS[me.role], self: true },
  ];
  for (const t of USER_TYPES) {
    const people = byType.get(t.role) ?? [];
    const who = (viewing && me.role === t.role ? people.find((p) => p.userId === me.userId) : undefined) ?? people.find((p) => p.userId === last[t.role]) ?? people[0];
    if (who) rows.push({ userId: who.userId, name: who.name, chip: t.label, role: t.role });
  }
  return (
    <div role="group" aria-labelledby="acct-switch-user" className={cn("grid", className)}>
      {rows.map((r) => {
        const current = r.userId === me.userId;
        return (
          <button
            key={r.userId}
            type="button"
            aria-current={current || undefined}
            title={r.role ? USER_TYPES.find((t) => t.role === r.role)?.sees : undefined}
            onClick={() => {
              if (current) return;
              if (r.self) stopViewAs();
              else void startViewAs(r.userId, r.role);
            }}
            className="hover:bg-accent flex min-h-10 w-full items-center gap-stack rounded-control px-2 text-left text-sm pointer-coarse:min-h-touch"
          >
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <Badge variant={current ? "brand" : "outline"} className="rounded-pill px-2.5">
              {r.chip}
            </Badge>
            <Check className={cn("size-4 shrink-0", !current && "invisible")} aria-hidden />
          </button>
        );
      })}
      {targets.isPending && <span className="text-muted-foreground px-2 py-1 text-sm">Loading people…</span>}
    </div>
  );
}

/** Banner controls while viewing: type pills (a list on narrow screens) and who of that type. */
export function UserTypeSwitcher({ role, userId, className }: { role: Role; userId: string; className?: string }) {
  const { targets, byType, viewType } = useUserTypes();
  const people = byType.get(role) ?? [];
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-inner", className)}>
      <UserTypePills current={role} className="hidden xl:flex" />
      <NativeSelect aria-label="User type" data-no-dirty className="min-w-0 flex-1 sm:flex-none xl:hidden" value={role} onChange={(e) => viewType(e.target.value as Role)}>
        {USER_TYPES.map((t) => (
          <NativeSelectOption key={t.role} value={t.role} disabled={t.role !== role && !byType.get(t.role)?.length}>
            {t.label}
            {t.role !== role && !targets.isPending && !byType.get(t.role)?.length ? " (no one yet)" : ""}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {people.length > 1 && (
        <NativeSelect aria-label="Person" data-no-dirty className="min-w-0 flex-1 sm:max-w-56 sm:flex-none" value={userId} onChange={(e) => void startViewAs(e.target.value, role)}>
          {people.map((p) => (
            <NativeSelectOption key={p.userId} value={p.userId}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
