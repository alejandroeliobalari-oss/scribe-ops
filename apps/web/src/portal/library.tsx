/**
 * Document centre (POR5, docs/adr/0027): the handbook, policies and Workday how-tos as links and
 * short text pages. Notices can link here. No uploads (no R2 until Roster is paid for).
 */
import { Link, useParams } from "react-router";
import { ArrowLeft, ExternalLink, FileText, Pin } from "lucide-react";
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type PortalDocumentView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useLibrary, useLibraryDoc } from "./hub-api";

function DocRow({ d }: { d: PortalDocumentView }) {
  const inner = (
    <>
      {d.kind === "link" ? <ExternalLink className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden /> : <FileText className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-inner font-medium">
          {d.title}
          {d.pinned && <Pin className="text-link size-3.5" aria-label="Pinned" />}
        </span>
        {d.summary && <span className="text-muted-foreground block text-xs">{d.summary}</span>}
      </span>
    </>
  );
  const cls = "hover:bg-accent flex items-start gap-stack px-4 py-2.5 text-sm";
  return d.kind === "link" ? (
    <a href={d.url ?? "#"} target="_blank" rel="noreferrer noopener" className={cls}>
      {inner}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  ) : (
    <Link to={`/library/${d.id}`} className={cls}>
      {inner}
    </Link>
  );
}

export function LibraryPage() {
  useDocumentTitle("Documents");
  const q = useLibrary();
  return (
    <div className="space-y-4">
      <PageHeader title="Documents" description="The handbook, policies and how-tos for Workday and the job." />
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data.length ? (
        <EmptyState icon={FileText} title="No documents yet">The handbook, policies and how-tos your managers add show up here.</EmptyState>
      ) : (
        DOCUMENT_CATEGORIES.filter((c) => q.data.some((d) => d.category === c)).map((c) => (
          <section key={c} className="space-y-2">
            <h2 className="text-title-card font-semibold">{DOCUMENT_CATEGORY_LABELS[c]}</h2>
            <Card className="py-0">
              <CardContent className="divide-y p-0">
                {q.data
                  .filter((d) => d.category === c)
                  .map((d) => (
                    <DocRow key={d.id} d={d} />
                  ))}
              </CardContent>
            </Card>
          </section>
        ))
      )}
    </div>
  );
}

export function LibraryDocPage() {
  const { id = "" } = useParams();
  const q = useLibraryDoc(id);
  useDocumentTitle(q.data?.title ?? "Document");
  return (
    <div className="space-y-4">
      <Button size="sm" variant="ghost" asChild>
        <Link to="/library">
          <ArrowLeft /> All documents
        </Link>
      </Button>
      {q.isPending ? (
        <Skeleton className="h-60" />
      ) : q.isError || !q.data ? (
        <EmptyState icon={FileText} title="This document isn't available">It may have been removed.</EmptyState>
      ) : (
        <article className="space-y-3">
          <div>
            <Badge variant="secondary">{DOCUMENT_CATEGORY_LABELS[q.data.category]}</Badge>
            <h1 className="text-title-page mt-1.5 font-semibold">{q.data.title}</h1>
            <p className="text-muted-foreground text-xs">
              Updated {new Date(q.data.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
              {q.data.updatedByName && ` by ${q.data.updatedByName}`}
            </p>
          </div>
          {q.data.kind === "link" ? (
            <Button asChild>
              <a href={q.data.url ?? "#"} target="_blank" rel="noreferrer noopener">
                <ExternalLink /> Open {q.data.title}
              </a>
            </Button>
          ) : (
            <Card className="py-0">
              <CardContent className="px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-line">{q.data.body}</CardContent>
            </Card>
          )}
        </article>
      )}
    </div>
  );
}
