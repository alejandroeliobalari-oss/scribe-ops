/** Small pieces the owner console's pages share. */
import type { CompanyStatus, OwnerCompanyRow, OwnerErrorView, OwnerLogEntry, SetupProgress } from "@scribe-ops/shared";
import { Link } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { formatDate, formatRelative } from "@/lib/format";
import { problem, useSetStatus } from "./api";

const STATUS: Record<CompanyStatus, [Status, string]> = { active: ["done", "Active"], suspended: ["late", "Suspended"], closed: ["cancelled", "Closed"] };
export function CompanyBadge({ status }: { status: CompanyStatus }) {
  const [s, label] = STATUS[status];
  return <StatusBadge status={s}>{label}</StatusBadge>;
}

/** The staff's own calendar day a moment fell on. */
export const day = (iso: string) => formatDate(new Date(iso).toLocaleDateString("en-CA"), "dayYear");
export const ago = (iso: string | null) => (iso ? formatRelative(iso) : "Never");
export const until = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Search matches the name, the address and whoever started it. */
export const matches = (q: string, ...parts: (string | null | undefined)[]) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = parts.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
};

export function Setup({ setup }: { setup: SetupProgress | null }) {
  if (!setup) return <span className="text-muted-foreground">Not tracked</span>;
  if (setup.finishedAt || setup.done >= setup.total) return <span>Finished</span>;
  return (
    <span className="flex items-center gap-2 tabular-nums">
      <Progress value={setup.done} max={setup.total} label={`${setup.done} of ${setup.total} setup steps done`} className="w-16" />
      {setup.done} of {setup.total}
    </span>
  );
}

export function CompanyName({ c }: { c: Pick<OwnerCompanyRow, "name" | "slug" | "url"> }) {
  return (
    <span className="min-w-0">
      <span className="block font-medium">{c.name}</span>
      {c.slug && <span className="text-muted-foreground block text-xs">{c.url ? c.url.replace("https://", "") : c.slug}</span>}
    </span>
  );
}

/** Suspend and resume, asked and confirmed the same way from every page. */
export function useStatusActions() {
  const confirm = useConfirm();
  const toast = useToast();
  const set = useSetStatus();
  const run = (c: { id: string; name: string }, status: CompanyStatus, done: string) => set.mutate({ id: c.id, status }, { onSuccess: () => toast(done), onError: (e) => toast(problem(e), "error") });
  return {
    pending: set.isPending,
    suspend: async (c: { id: string; name: string }) => {
      const ok = await confirm({
        title: `Suspend ${c.name}?`,
        description: "Its people see a notice instead of Roster, and its emails, texts, reminders and public links stop. Nothing is deleted, and you can resume it at any time.",
        confirmLabel: "Suspend company",
        cancelLabel: "Cancel",
        destructive: true,
      });
      if (ok) run(c, "suspended", `${c.name} suspended.`);
    },
    resume: (c: { id: string; name: string }) => run(c, "active", `${c.name} is active again.`),
  };
}

export function ErrorList({ errors, empty }: { errors: OwnerErrorView[]; empty: string }) {
  return (
    <Card className="gap-0 py-0">
      {errors.length === 0 ? (
        <EmptyState size="compact" title={empty} className="px-4" />
      ) : (
        <ul className="divide-y">
          {errors.map((e) => (
            <li key={e.id} className="px-4 py-row">
              <p className="text-sm font-medium break-words">{e.where}</p>
              <p className="text-sm break-words">{e.message}</p>
              <p className="text-muted-foreground text-xs">
                {e.company && (
                  <>
                    <Link to={`/owner/companies/${e.company.id}`} className="text-link hover:underline">
                      {e.company.name}
                    </Link>
                    {" · "}
                  </>
                )}
                {e.count === 1 ? "Once" : `${e.count.toLocaleString()} times`}, last {ago(e.lastAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function LogList({ entries, empty, withCompany }: { entries: OwnerLogEntry[]; empty: string; withCompany?: boolean }) {
  return (
    <Card className="gap-0 py-0">
      {entries.length === 0 ? (
        <EmptyState size="compact" title={empty} className="px-4" />
      ) : (
        <ul className="divide-y">
          {entries.map((l) => (
            <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-row text-sm">
              <span className="min-w-0 break-words">
                {l.summary}
                <span className="text-muted-foreground"> by {l.who}</span>
              </span>
              <span className="text-muted-foreground flex gap-3 text-xs">
                {withCompany && l.company && (
                  <Link to={`/owner/companies/${l.company.id}`} className="text-link hover:underline">
                    Open company
                  </Link>
                )}
                <time dateTime={l.at}>{until(l.at)}</time>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
