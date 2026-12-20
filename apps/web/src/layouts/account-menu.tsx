/**
 * One account menu on every screen size (SHL11, PHO16): who you are, theme (COL1), row spacing,
 * start page (SHL17), notification settings, the phone tabs and pinned pages, install (PUB6),
 * shortcuts, the tour, View as, and Sign out. Desktop opens it from your name at the bottom of
 * the sidebar; phones from the initials in the header.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Bell, ChevronRight, Download, Eye, Keyboard, LayoutGrid, LogOut, Mail, Map as MapIcon, MessageSquareWarning, Monitor, Moon, Sun, UserRound } from "lucide-react";
import { ROLE_LABELS } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEmailStatus } from "@/components/email/google-status";
import { useToast } from "@/components/toast";
import { useStartPage } from "@/features/manager-ai/api";
import { useMe } from "@/lib/auth";
import { useDensity } from "@/lib/density";
import { useSignOut } from "@/lib/sign-out";
import { canInstall, isInstalled, onInstallChange, promptInstall } from "@/lib/sw-register";
import { useTheme, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { navFor, navPages } from "@/routes/nav";
import { RecentRecords } from "@/features/ease/records";
import { UserSwitchList } from "@/features/admin-tools/user-type-switcher";
import { openShell } from "./shell-events";
import { updateNavPrefs, useNavPrefs, type StartPageChoice } from "./nav-prefs";

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("bg-avatar text-avatar-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-pill text-xs font-semibold", className)}>
      {initials(name)}
    </span>
  );
}

/** The start page this person chose (a nav item id): on this device first, else their saved choice. */
export function useStartChoice(): StartPageChoice {
  const me = useMe();
  return useNavPrefs().start ?? me.startPage ?? "calendar";
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function Row({ icon: Icon, children, onClick, dot, className }: { icon: typeof Sun; children: React.ReactNode; onClick: () => void; dot?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(className, "hover:bg-accent flex min-h-10 w-full items-center gap-stack rounded-control px-2 text-left text-sm pointer-coarse:min-h-touch")}
    >
      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <span className="flex-1">{children}</span>
      {dot && <span className="bg-warning size-2 rounded-pill" aria-hidden />}
      <ChevronRight className="text-muted-foreground size-4" aria-hidden />
    </button>
  );
}

function Setting({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-inner sm:flex sm:items-center sm:justify-between sm:gap-group [&_[data-slot=toggle-group]]:w-full sm:[&_[data-slot=toggle-group]]:w-auto [&_[data-slot=toggle-group-item]]:flex-1 [&_[data-slot=toggle-group-item]]:px-2">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      {children}
    </div>
  );
}

export function AccountMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const me = useMe();
  const toast = useToast();
  const signOut = useSignOut();
  const [theme, setTheme] = useTheme();
  const [density, setDensity] = useDensity();
  const start = useStartChoice();
  const saveStart = useStartPage();
  // User type switcher: local and staging only (the API says where), never on the live site.
  const viewAs = !!me.userSwitcher;
  const google = useEmailStatus();
  const googleMissing = me.permissions.includes("settings") && !!google.data && (!google.data.google || google.data.google.missingScopes.length > 0);
  const [installable, setInstallable] = useState(() => canInstall() && !isInstalled());
  useEffect(() => onInstallChange(() => setInstallable(canInstall() && !isInstalled())), []);

  const then = (fn: () => void) => () => {
    onOpenChange(false);
    // Let this dialog close first: one overlay at a time (CMP4).
    setTimeout(fn, 0);
  };

  // EVE10: any page in the menu can be the start page, saved to the account so every device follows.
  const { groups, settings } = navFor(me.permissions, me.flags ?? {});
  const pages = navPages(groups, settings);
  const pickStart = (v: StartPageChoice) => {
    updateNavPrefs(() => ({ start: v }));
    saveStart.mutate(v);
    toast(`Roster now opens on ${pages.find((p) => p.id === v)?.label ?? "that page"}.`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} dirty={false} aria-labelledby="account-title" className="sm:mt-auto sm:mr-auto sm:mb-4 sm:ml-4 sm:max-w-sm">
      <DialogHeader className="min-w-0">
        <div className="flex min-w-0 items-center gap-stack">
          <Avatar name={me.name} className="size-10 text-sm" />
          <div className="min-w-0">
            <DialogTitle id="account-title" className="truncate">
              {me.name}
            </DialogTitle>
            <DialogDescription className="break-words">
              {ROLE_LABELS[me.role]} · {me.email}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="space-y-3">
        <Setting label="Theme" id="acct-theme">
          <ToggleGroup aria-labelledby="acct-theme">
            {THEMES.map((t) => (
              <ToggleGroupItem key={t.value} pressed={theme === t.value} onClick={() => setTheme(t.value)}>
                <t.icon aria-hidden /> {t.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Setting>
        <Setting label="Rows" id="acct-density">
          <ToggleGroup aria-labelledby="acct-density">
            <ToggleGroupItem pressed={density === "compact"} onClick={() => setDensity("compact")}>
              Compact
            </ToggleGroupItem>
            <ToggleGroupItem pressed={density === "comfortable"} onClick={() => setDensity("comfortable")}>
              Comfortable
            </ToggleGroupItem>
          </ToggleGroup>
        </Setting>
        <Setting label="Start on" id="acct-start">
          <NativeSelect aria-labelledby="acct-start" data-no-dirty className="w-full sm:w-48" value={pages.some((p) => p.id === start) ? start : "calendar"} onChange={(e) => pickStart(e.target.value)}>
            {groups.map((g, i) => (
              <optgroup key={g.label ?? i} label={g.label ?? "Daily work"}>
                {g.items.flatMap((i) => [i, ...(i.sections ?? [])]).map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.label}
                  </NativeSelectOption>
                ))}
              </optgroup>
            ))}
            {settings && <NativeSelectOption value={settings.id}>{settings.label}</NativeSelectOption>}
          </NativeSelect>
        </Setting>
      </div>

      {viewAs && (
        <div className="-mx-2 grid gap-inner border-t pt-3">
          <span id="acct-switch-user" className="text-muted-foreground px-2 text-sm">
            Switch user: local and staging only, to see each user type
          </span>
          <UserSwitchList />
        </div>
      )}

      <RecentRecords onNavigate={() => onOpenChange(false)} />

      <nav aria-label="Account" className="-mx-2 border-t pt-2">
        <Row icon={Bell} onClick={then(() => openShell("notification-settings"))}>
          Notification settings
        </Row>
        <Link
          to="/settings?page=you"
          onClick={() => onOpenChange(false)}
          className="hover:bg-accent flex min-h-10 w-full items-center gap-stack rounded-control px-2 text-sm pointer-coarse:min-h-touch"
        >
          <UserRound className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <span className="flex-1">All your settings</span>
          <ChevronRight className="text-muted-foreground size-4" aria-hidden />
        </Link>
        <Row icon={LayoutGrid} onClick={then(() => openShell("customize-nav"))}>
          Phone tabs and pinned pages
        </Row>
        {googleMissing && (
          <Link
            to="/settings?page=email"
            onClick={() => onOpenChange(false)}
            className="hover:bg-accent flex min-h-10 w-full items-center gap-stack rounded-control px-2 text-sm pointer-coarse:min-h-touch"
          >
            <Mail className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <span className="flex-1">{google.data?.google ? "Reconnect Google" : "Connect Google for email and calendar"}</span>
            <span className="bg-warning size-2 rounded-pill" aria-hidden />
            <ChevronRight className="text-muted-foreground size-4" aria-hidden />
          </Link>
        )}
        {installable && (
          <Row
            icon={Download}
            onClick={() => {
              void promptInstall().then((ok) => ok && toast("Roster is installed. Open it from your home screen or dock."));
            }}
          >
            Install Roster on this device
          </Row>
        )}
        {viewAs && (
          <Row icon={Eye} onClick={then(() => openShell("view-as"))}>
            View Roster as someone specific
          </Row>
        )}
        <Row icon={Keyboard} className="pointer-coarse:hidden" onClick={then(() => openShell("shortcuts"))}>
          Keyboard shortcuts
        </Row>
        <Row icon={MapIcon} onClick={then(() => openShell("tour"))}>
          Take the tour
        </Row>
        <Row icon={MessageSquareWarning} onClick={then(() => openShell("report-problem"))}>
          Report a problem or idea
        </Row>
      </nav>

      <Button variant="outline" onClick={signOut}>
        <LogOut /> Sign out
      </Button>
    </Dialog>
  );
}
