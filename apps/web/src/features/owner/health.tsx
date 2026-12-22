/** The whole site's health, and what staff did. Companies see neither: they can't fix these (docs/adr/0071). */
import { CheckCircle2, Clock } from "lucide-react";
import { QueryError } from "@/components/empty-state";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { SkeletonRows } from "@/components/ui/skeleton";
import { JobsList, LimitsList } from "@/features/admin-health/sections";
import { useHealth, useStaffLog } from "./api";
import { ErrorList, LogList } from "./parts";

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function HealthPage() {
  const q = useHealth();
  const v = q.data;
  const missed = v?.jobs.filter((j) => j.overdue).length ?? 0;
  const failed = v?.jobs.filter((j) => !j.overdue && !j.lastOk).length ?? 0;
  const near = v?.usage.metrics.filter((m) => m.warn).length ?? 0;
  const trouble = [missed && `${many(missed, "job")} missed a run`, failed && `${many(failed, "job")} failed last time`, near && `${many(near, "daily limit")} at 80% or more`].filter(Boolean);
  return (
    <div className="space-y-6">
      <PageHeader title="Health" description="Scheduled jobs, Cloudflare's daily limits and errors, for every company together. Staff get a notification when a job stops or a limit is close." />
      {q.isPending ? (
        <SkeletonRows />
      ) : !v ? (
        <QueryError message="Couldn't load the health checks." onRetry={() => q.refetch()} />
      ) : (
        <>
          {trouble.length ? (
            <Alert variant="warning">
              <AlertTitle>Needs a look</AlertTitle>
              <AlertDescription>{trouble.join(", ")}.</AlertDescription>
            </Alert>
          ) : (
            <Alert>
              {v.jobs.length ? <CheckCircle2 className="text-success" aria-hidden /> : <Clock aria-hidden />}
              <AlertTitle>{v.jobs.length ? "Jobs and limits look fine" : "No job has run yet"}</AlertTitle>
            </Alert>
          )}
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <section className="min-w-0 space-y-3">
              <SectionHeader title="Recent errors" description="A company's own errors carry its name." />
              <ErrorList errors={v.errors} empty="No errors recorded." />
            </section>
            <section className="min-w-0 space-y-3">
              <SectionHeader title="Limits today" description="Cloudflare's daily caps for the whole site. They reset at midnight UTC." />
              <LimitsList usage={v.usage} />
            </section>
          </div>
          <section className="space-y-3">
            <SectionHeader title="Jobs" description="When each scheduled job last ran." />
            {v.jobs.length ? <JobsList jobs={v.jobs} /> : <p className="text-muted-foreground text-sm">Jobs show here after their first run.</p>}
          </section>
        </>
      )}
    </div>
  );
}

export function StaffLogPage() {
  const q = useStaffLog();
  return (
    <div className="space-y-6">
      <PageHeader title="Staff log" description="What Roster staff did in this console, newest first. The company sees its own entries in its activity log." />
      {q.isPending ? <SkeletonRows /> : q.isError ? <QueryError message="Couldn't load the log." onRetry={() => q.refetch()} /> : <LogList entries={q.data} empty="Nothing yet." withCompany />}
    </div>
  );
}
