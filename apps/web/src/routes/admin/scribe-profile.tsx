/**
 * Scribe profile (docs/adr/0023): everything on file about one Scribe on a single page, for every
 * manager. Edits happen on the Scribes page (Edit opens it there); a Chief Scribe looking at a
 * Scribe in another division gets "Ask to change" instead. Behind the scribe_profiles flag.
 * Never shows patient information (docs/adr/0004): only directory, schedule and HR fields.
 */
import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Eye, ListChecks, Mail, Pencil, Phone, Send } from "lucide-react";
import type { DirectoryScribe } from "@scribe-ops/shared";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { get } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { startViewAs, useViewAsTargets } from "@/features/admin-tools/api";
import { ContactButtons } from "@/features/directory/people-ui";
import type { ScribeProfileView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { PinRecordButton, useRememberRecord } from "@/features/ease/records";
import { ScribePhotoRow } from "@/features/scribe-portal/scribe-photo-row";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useFlag } from "@/lib/flags";
import { LdaBadge } from "@/features/directory/lda";
import { errorMessage, formatDate, formatDateTime, todayLocal } from "@/features/directory/shared";
import { ScribePeoplePanel } from "@/features/people/scribe-panel";
import { useChangeRequests, useScribeProfile } from "@/features/scribe-profiles/api";
import { ChangeRequestCard } from "@/features/scribe-profiles/change-requests";
import { OnboardingSection } from "@/features/onboarding/profile-panel";
import { CoachingSection, QualitySection, TrainingSection } from "@/features/talent/profile-sections";
import { ShoutOutsSection } from "@/features/portal-round3/manager";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-stack py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
const none = <span className="text-muted-foreground">Not on file</span>;

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const STAGE: Record<string, string> = { offer: "Offer", paperwork: "Paperwork", training: "Training", shadowing: "Shadowing", solo: "Solo" };

export function ScribeProfilePage() {
  const { id } = useParams();
  const on = useFlag("scribe_profiles");
  const profile = useScribeProfile(on ? id : undefined);
  if (!on) return <PageHeader title="Scribe profile" description="Scribe profiles are turned off for your organization." />;
  if (profile.isPending) return <Skeleton className="h-64" />;
  if (profile.isError)
    return (
      <Card className="py-0">
        <QueryError message={errorMessage(profile.error)} onRetry={() => profile.refetch()} />
      </Card>
    );
  return <Profile p={profile.data} />;
}

function Profile({ p }: { p: ScribeProfileView }) {
  const history = useChangeRequests("all", { scribeId: p.id });
  const inTraining = !!p.soloFrom && p.soloFrom > todayLocal();
  const record = { kind: "scribe" as const, id: p.id, title: p.name, to: `/scribes/${p.id}` };
  useRememberRecord(record);
  const approvers = p.divisionChiefs.length ? p.divisionChiefs.map((c) => c.name).join(" or ") : "the Senior Chief Scribe";
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" className="-ml-2" asChild>
        <Link to="/scribes">
          <ArrowLeft /> Scribes
        </Link>
      </Button>
      {p.photoUrl ? (
        <ScribePhotoRow id={p.id} name={p.name} photoUrl={p.photoUrl} canEdit={p.canEdit} />
      ) : (
        <ScribeAvatar name={p.name} photoUrl={null} size="lg" />
      )}
      <PageHeader
        title={p.name}
        description={
          <span className="flex flex-wrap items-center gap-inner">
            {p.divisions.length ? (
              p.divisions.map((d) => (
                <Badge key={d.id} variant="secondary">
                  {d.name} division
                </Badge>
              ))
            ) : (
              <Badge variant="secondary">No division</Badge>
            )}
            {!p.active && <Badge variant="cancelled">Inactive</Badge>}
            {p.onProbation && <Badge variant="attention">Probation</Badge>}
            {inTraining && <Badge variant="info">In training</Badge>}
            {p.lastDayAvailable && <LdaBadge lastDayAvailable={p.lastDayAvailable} />}
            {p.pendingRequests > 0 && <Badge variant="requested">{p.pendingRequests === 1 ? "1 change waiting" : `${p.pendingRequests} changes waiting`}</Badge>}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-stack">
            <ContactButtons phone={p.phone} name={p.name} />
            <PinRecordButton record={record} />
            <SeeWhatTheySee scribeId={p.id} name={p.name} />
            <Button asChild variant={p.canEdit ? "default" : "outline"}>
              <Link to={`/scribes?id=${p.id}`}>{p.canEdit ? <><Pencil /> Edit</> : <><Send /> Ask to change</>}</Link>
            </Button>
          </div>
        }
      />
      <CompleteProfile p={p} />
      {!p.canEdit && (
        <p className="text-sm">
          {p.name} is managed by {p.divisions.length ? `the ${p.divisions.map((d) => d.name).join(" and ")} ${p.divisions.length === 1 ? "division" : "divisions"}` : "the senior roles"}. Changes you ask for go to {approvers}.
        </p>
      )}

      <div className="grid items-start gap-group lg:grid-cols-2">
        <Section title="Contact">
          <dl className="divide-y">
            <Row label="Work email">
              <a className="text-link inline-flex max-w-full items-center gap-inner hover:underline" href={`mailto:${p.workEmail}`}>
                <Mail className="size-3.5 shrink-0" aria-hidden /> <span className="min-w-0 break-all">{p.workEmail}</span>
              </a>
            </Row>
            <Row label="Personal email">{p.personalEmail ?? <span className="text-warning-foreground">Missing</span>}</Row>
            <Row label="Phone">
              {p.phone ? (
                <a className="text-link inline-flex items-center gap-inner hover:underline" href={`tel:${p.phone}`}>
                  <Phone className="size-3.5" aria-hidden /> {p.phone}
                </a>
              ) : (
                none
              )}
            </Row>
            <Row label="Roster sign-in">{p.hasSignedIn ? "Signed in" : <span className="text-muted-foreground">Hasn't signed in yet</span>}</Row>
          </dl>
        </Section>

        <Section title="Employment">
          <dl className="divide-y">
            <Row label={p.divisions.length > 1 ? "Divisions" : "Division"}>
              {p.divisions.length ? p.divisions.map((d) => d.name).join(", ") : none}
              {p.divisionChiefs.length > 0 && <span className="text-muted-foreground block text-xs">Chief Scribe: {p.divisionChiefs.map((c) => c.name).join(", ")}</span>}
            </Row>
            <Row label="Employee ID">{p.employeeId ?? none}</Row>
            <Row label="Start date">{p.startDate ? formatDate(p.startDate) : none}</Row>
            <Row label="Solo from">{p.soloFrom ? `${formatDate(p.soloFrom)}${inTraining ? " (in training)" : ""}` : <span className="text-muted-foreground">Past training</span>}</Row>
            {p.onboardingStage && <Row label="Onboarding">{STAGE[p.onboardingStage] ?? p.onboardingStage}</Row>}
            <Row label="Last day available">{p.lastDayAvailable ? formatDate(p.lastDayAvailable) : <span className="text-muted-foreground">None set</span>}</Row>
            <Row label="Probation">{p.onProbation ? p.probationReason || "Yes" : "No"}</Row>
          </dl>
        </Section>

        <Section title="Skills and matching" description="Used to match providers who need a language or prefer a scribe's gender.">
          <dl className="divide-y">
            <Row label="Other languages">{p.languages.length ? p.languages.join(", ") : <span className="text-muted-foreground">English only</span>}</Row>
            <Row label="Gender">{p.gender === "female" ? "Female" : p.gender === "male" ? "Male" : none}</Row>
            <Row label="Skills">
              {p.skills.length ? (
                <span className="flex flex-wrap gap-inner">
                  {p.skills.map((s) => (
                    <Badge key={s} variant="outline">
                      {s}
                    </Badge>
                  ))}
                </span>
              ) : (
                none
              )}
            </Row>
          </dl>
        </Section>

        <Section title="Site training">
          {p.sites.length ? (
            <ul className="divide-y text-sm">
              {p.sites.map((s) => (
                <li key={s.id} className="flex justify-between gap-stack py-1.5">
                  <span>{s.name}</span>
                  <span className="text-muted-foreground">{s.trainedOn ? `since ${formatDate(s.trainedOn)}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">Not trained at any site yet.</p>
          )}
        </Section>

        <Section title="Upcoming shifts">
          {p.upcomingShifts.length ? (
            <ul className="divide-y text-sm">
              {p.upcomingShifts.map((s) => (
                <li key={s.id} className="grid gap-0.5 py-1.5">
                  <span className="font-medium">{formatDateTime(s.startsAt)}</span>
                  <span className="text-muted-foreground text-xs">
                    {s.providerName} · {s.siteName}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">No shifts coming up.</p>
          )}
        </Section>

        <Section title="Recent record">
          <dl className="divide-y">
            <Row label="Last 30 days">
              {p.stats.shifts30d} {p.stats.shifts30d === 1 ? "shift" : "shifts"}, {p.stats.hours30d}&nbsp;h
            </Row>
            <Row label="Call-outs">{p.stats.callOuts90d} in the last 90 days</Row>
            <Row label="Time off">
              {p.stats.upcomingTimeOff.length
                ? p.stats.upcomingTimeOff.map((t) => (t.startDate === t.endDate ? formatDate(t.startDate) : `${formatDate(t.startDate)} to ${formatDate(t.endDate)}`)).join("; ")
                : <span className="text-muted-foreground">None approved in the next 90 days</span>}
            </Row>
          </dl>
        </Section>
      </div>

      <ScribePeoplePanel scribeId={p.id} />

      <OnboardingSection scribeId={p.id} />

      <div className="grid items-start gap-group lg:grid-cols-2">
        <QualitySection scribeId={p.id} />
        <div className="space-y-4">
          <CoachingSection scribeId={p.id} />
          <TrainingSection scribeId={p.id} canEdit={p.canEdit} />
          <ShoutOutsSection scribeId={p.id} />
        </div>
      </div>

      <section className="space-y-2">
        <h2 className="text-title-card font-semibold">Profile changes</h2>
        {history.isPending ? (
          <Skeleton className="h-16" />
        ) : history.data?.length ? (
          history.data.map((r) => <ChangeRequestCard key={r.id} request={r} showScribe={false} />)
        ) : (
          <Card className="py-0">
            <EmptyState title="No profile changes">Edits that Chief Scribes in other divisions ask for show up here.</EmptyState>
          </Card>
        )}
      </section>
    </div>
  );
}

/** DIR9: what's missing from a profile, each with a link to the editor section that holds it. */
function CompleteProfile({ p }: { p: ScribeProfileView }) {
  const missing = [
    !p.phone && { label: "Phone", section: "details" },
    !p.personalEmail && { label: "Personal email (reminders go here)", section: "details" },
    !p.divisions.length && { label: "Home division", section: "work" },
    !p.startDate && { label: "Start date", section: "work" },
  ].filter((x): x is { label: string; section: string } => !!x);
  if (!missing.length || !p.canEdit) return null;
  return (
    <Card className="border-dashed" data-print="hide">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <ListChecks className="size-4" aria-hidden /> Complete profile
        </CardTitle>
        <CardDescription>
          {missing.length === 1 ? "One thing is" : `${missing.length} things are`} missing from {p.name.split(/\s+/)[0]}'s record.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-wrap gap-stack">
          {missing.map((m) => (
            <li key={m.label}>
              <Button asChild variant="outline" size="sm">
                <Link to={`/scribes?id=${p.id}&section=${m.section}`}>Add {m.label.charAt(0).toLowerCase() + m.label.slice(1)}</Link>
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** FIR5: open Roster as this scribe sees it (logged), using View as. */
function SeeWhatTheySee({ scribeId, name }: { scribeId: string; name: string }) {
  // User type switcher: local and staging only, never on the live site.
  const me = useMe();
  const can = useCan("team") && !!me.userSwitcher;
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes"), enabled: can });
  const targets = useViewAsTargets(can);
  const userId = scribes.data?.find((s) => s.id === scribeId)?.userId;
  if (!can || !userId || !targets.data?.some((t) => t.userId === userId)) return null;
  return (
    <Button variant="outline" onClick={() => void startViewAs(userId)}>
      <Eye /> See what {name.split(/\s+/)[0]} sees
    </Button>
  );
}
