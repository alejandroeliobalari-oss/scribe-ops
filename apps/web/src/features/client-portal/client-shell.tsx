/**
 * The client portal (docs/adr/0036): one page, the metrics dashboard, for a Client login. No
 * navigation, chat, bell or live updates: a Client only ever sees their own metrics.
 */
import { LogOut } from "lucide-react";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { useSignOut } from "@/lib/sign-out";
import { usePageViews } from "@/features/follow-up/usage";
import { ClientDashboardView } from "./dashboard";

const clientPage = () => "dashboard";

export function ClientShell() {
  const me = useMe();
  const signOut = useSignOut();
  usePageViews("client", clientPage);
  return (
    <div className="min-h-svh">
      <header className="bg-card sticky top-0 z-sticky border-b print:static print:border-0">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-stack px-4">
          <div className="flex min-w-0 items-center gap-stack">
            <BrandMark className="text-xl" />
            {me.client && <span className="text-muted-foreground truncate border-l pl-3 text-sm">{me.client.name}</span>}
          </div>
          <div className="flex items-center gap-inner print:hidden">
            <span className="text-muted-foreground hidden text-sm sm:inline">{me.name}</span>
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">
        <ClientDashboardView />
      </main>
    </div>
  );
}
