/**
 * Scribe view: Preference Documents for the providers this scribe has shifts with.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useQuery } from "@tanstack/react-query";
import type { MyProvider } from "@scribe-ops/shared";
import { FileText } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { DocumentList } from "@/features/directory/documents";
import { errorMessage, formatDateTime } from "@/features/directory/shared";

export function ProviderDocsPage() {
  // Refetches when documents change; shift changes are picked up on reconnect or the next visit.
  const providers = useQuery({ queryKey: liveKey("preference_document", "mine"), queryFn: () => get<MyProvider[]>("/api/directory/my-providers") });

  return (
    <div className="space-y-4">
      <PageHeader title="Provider docs" description="How each provider you work with likes things done. Read these before your first shift with someone new." />
      {providers.isPending && <Skeleton className="h-24" />}
      {providers.isError && (
        <Card className="py-0"><QueryError message={errorMessage(providers.error)} onRetry={() => providers.refetch()} /></Card>
      )}
      {providers.data?.length === 0 && (
        <Card>
          <EmptyState icon={FileText} title="No provider docs yet">
            Once you have shifts with a provider, their preference sheets appear here.
          </EmptyState>
        </Card>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {providers.data?.map((p) => (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle>{p.name}</CardTitle>
              <CardDescription>
                {[p.specialty, p.nextShiftAt && `Next shift ${formatDateTime(p.nextShiftAt)}`].filter(Boolean).join(" · ")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DocumentList documents={p.documents} />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
