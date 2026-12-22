/**
 * One company. Layout after Shopify's customer page (Refero): numbers across the top, what
 * happened in the main column, who and what it is at the side, the serious actions under More.
 * It shows counts and contacts only; its schedules and people need support access.
 */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ChevronLeft, Download, Eye, Mail, Pause, Play, XCircle } from "lucide-react";
import { ACTIVE_WORKER_DAYS, tzLabel, type OwnerCompanyDetail } from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Stat, StatStrip } from "@/components/ui/stat";
import { ApiError } from "@/lib/api";
import { NumbersCard } from "./numbers";
import { problem, useCompany, useExportCompany, useOpenSupport, useSetStatus } from "./api";
import { CompanyBadge, ErrorList, LogList, Setup, ago, day, until, useStatusActions } from "./parts";

export function CompanyDetailPage() {
  const { id = "" } = useParams();
  const q = useCompany(id);
  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb" className="mb-2">
        <Link to="/owner" className="text-muted-foreground hover:text-foreground inline-flex min-h-6 items-center gap-1 text-sm">
          <ChevronLeft className="size-4" aria-hidden />
          Companies
        </Link>
      </nav>
      {q.isPending ? (
        <SkeletonRows />
      ) : q.data ? (
        <Company c={q.data} />
      ) : (
        <>
          <PageHeader title="Company" />
          <QueryError message={q.error instanceof ApiError && q.error.status === 404 ? "That company isn't here any more." : "Couldn't load this company."} onRetry={() => q.refetch()} />
        </>
      )}
    </div>
  );
}

function Company({ c }: { c: OwnerCompanyDetail }) {
  const toast = useToast();
  const { suspend, resume, pending } = useStatusActions();
  const exportData = useExportCompany();
  const [closing, setClosing] = useState(false);
  const download = () => exportData.mutate(c.id, { onSuccess: () => toast("Export downloaded."), onError: (e) => toast(problem(e, "Couldn't make the export."), "error") });
  const back = (
    <Button variant="outline" size="sm" loading={pending} onClick={() => resume(c)}>
      <Play /> {c.status === "closed" ? "Reopen company" : "Resume company"}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <CompanyBadge status={c.status} />
            {c.url ? (
              <a href={c.url} className="text-link hover:underline">
                {c.url.replace("https://", "")}
              </a>
            ) : (
              c.slug
            )}
          </span>
        }
        actions={
          c.status !== "closed" && (
            <Menu label={`More actions for ${c.name}`} trigger="More actions">
              {c.status === "active" ? (
                <MenuItem icon={Pause} onSelect={() => void suspend(c)}>
                  Suspend
                </MenuItem>
              ) : (
                <MenuItem icon={Play} onSelect={() => resume(c)}>
                  Resume
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem icon={XCircle} destructive onSelect={() => setClosing(true)}>
                Close company
              </MenuItem>
            </Menu>
          )
        }
      />
      {c.status === "suspended" && (
        <Alert variant="warning" action={back}>
          <Pause aria-hidden />
          <AlertTitle>{c.name} is suspended</AlertTitle>
          <AlertDescription>Its people see a notice when they sign in, and its emails, texts, reminders and public links have stopped. Its data is as they left it.</AlertDescription>
        </Alert>
      )}
      {c.status === "closed" && (
        <Alert
          variant="warning"
          action={
            <>
              <Button variant="outline" size="sm" loading={exportData.isPending} onClick={download}>
                <Download /> Export its data
              </Button>
              {back}
            </>
          }
        >
          <XCircle aria-hidden />
          <AlertTitle>{c.name} is closed</AlertTitle>
          <AlertDescription>Everyone is signed out and nothing runs for it. Its data is still here: export it for them, or reopen the company.</AlertDescription>
        </Alert>
      )}
      <StatStrip>
        <Stat label="Active workers" value={c.activeWorkers.toLocaleString()} hint={`Last ${ACTIVE_WORKER_DAYS} days`} />
        <Stat label="Shifts" value={c.counts.shiftsLast30.toLocaleString()} hint={`Last ${ACTIVE_WORKER_DAYS} days`} />
        <Stat label="Managers" value={c.managers.toLocaleString()} />
        <Stat label="Last active" value={<span className="text-title-section">{ago(c.lastActiveAt)}</span>} />
      </StatStrip>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <SupportCard c={c} />
          <NumbersCard c={c} />
          <section className="space-y-3">
            <SectionHeader title="Recent errors" />
            <ErrorList errors={c.errors} empty="No errors in this company." />
          </section>
          <section className="space-y-3">
            <SectionHeader title="What staff did" />
            <LogList entries={c.log} empty="Staff haven't changed anything here." />
          </section>
        </div>
        <aside className="min-w-0 space-y-6" aria-label="About this company">
          <Card>
            <CardHeader title="Contacts" />
            <CardContent>
              {c.contacts.length ? (
                <ul className="space-y-3">
                  {c.contacts.map((p) => (
                    <li key={p.email} className="text-sm">
                      <span className="block font-medium">{p.name}</span>
                      <span className="text-muted-foreground block text-xs">{p.role}</span>
                      <a href={`mailto:${p.email}`} className="text-link inline-flex min-h-6 items-center gap-1 break-all hover:underline">
                        <Mail className="size-3.5 shrink-0" aria-hidden />
                        {p.email}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">No manager can change this company's settings.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Details" />
            <CardContent>
              <dl className="space-y-3 text-sm">
                <Row label="Created">{day(c.createdAt)}</Row>
                {c.startedBy && (
                  <Row label="Started by">
                    {c.startedBy.name}
                    <span className="text-muted-foreground block text-xs break-all">{c.startedBy.email}</span>
                  </Row>
                )}
                <Row label="Setup">
                  <Setup setup={c.setup} />
                  {c.setup?.next && !c.setup.finishedAt && <span className="text-muted-foreground block text-xs">Next: {c.setup.next}</span>}
                </Row>
                <Row label="Time zone">{tzLabel(c.timezone)}</Row>
                <Row label="Who can sign in">{c.signInDomains.length ? `Staff with ${c.signInDomains.join(", ")} emails` : "Anyone they invite"}</Row>
                <Row label="In the directory">
                  {c.counts.workers.toLocaleString()} workers, {c.counts.providers.toLocaleString()} providers, {c.counts.sites.toLocaleString()} sites
                </Row>
                {c.emails && (
                  <Row label="Emails sent today">
                    {(c.emails.value ?? 0).toLocaleString()} of {c.emails.limit.toLocaleString()}
                  </Row>
                )}
                <Row label="Jobs last ran">{ago(c.lastJobAt)}</Row>
              </dl>
            </CardContent>
          </Card>
        </aside>
      </div>
      <CloseDialog c={c} open={closing} onOpenChange={setClosing} />
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function SupportCard({ c }: { c: OwnerCompanyDetail }) {
  const open = useOpenSupport();
  const toast = useToast();
  const s = c.support;
  return (
    <Card>
      <CardHeader
        title="Support access"
        description={
          s
            ? `${s.grantedBy} let support in until ${until(s.endsAt)}. You can look but not change anything, and they see every page you open.`
            : `You can't see inside ${c.name}. One of its managers can let you in for a while from Settings > Security.`
        }
        action={
          s &&
          c.status === "active" && (
            <Button size="sm" loading={open.isPending} onClick={() => open.mutate(c.id, { onError: (e) => toast(problem(e), "error") })}>
              <Eye /> Look inside
            </Button>
          )
        }
      />
      {s?.reason && (
        <CardContent>
          <blockquote className="border-l-2 pl-3 text-sm">{s.reason}</blockquote>
        </CardContent>
      )}
    </Card>
  );
}

function CloseDialog({ c, open, onOpenChange }: { c: OwnerCompanyDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [typed, setTyped] = useState("");
  const set = useSetStatus();
  const toast = useToast();
  const same = typed.trim().toLowerCase() === c.name.trim().toLowerCase();
  const done = () => {
    setTyped("");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : done())} dirty={false} aria-labelledby="close-h" className="sm:max-w-md">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          if (same) set.mutate({ id: c.id, status: "closed", confirmName: typed }, { onSuccess: () => (done(), toast(`${c.name} closed.`)), onError: (err) => toast(problem(err), "error") });
        }}
      >
        <DialogHeader>
          <DialogTitle id="close-h">Close {c.name}?</DialogTitle>
          <DialogDescription>Everyone is signed out and nothing runs for it. Its data stays, so you can export it for them or reopen the company later.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label={`Type ${c.name} to close it`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={done}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" disabled={!same} loading={set.isPending}>
            Close company
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
