/** Restore deleted records (ADM9, workstream 8, flag "restore_deleted"), on the Activity page. */
import { RotateCcw } from "lucide-react";
import { DELETED_KEEP_DAYS, type Restorable } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useFlag } from "@/lib/flags";
import { useCan } from "@/lib/auth";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { useDeleted, useRestore } from "./api";

const KIND: Record<Restorable, string> = { shift: "Shift", provider: "Provider", task: "Task" };

export function DeletedCard() {
  const flag = useFlag("restore_deleted");
  const can = useCan("edit_directory");
  return flag && can ? <DeletedInner /> : null;
}

function DeletedInner() {
  const q = useDeleted();
  const restore = useRestore();
  const toast = useToast();
  const rows = q.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recently deleted</CardTitle>
        <CardDescription>Shifts, providers and tasks deleted in the last {DELETED_KEEP_DAYS}&nbsp;days. Restore puts them back as they were (a provider's preference documents can't come back).</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? null : rows.length === 0 ? (
          <p className="text-sm">No deleted records lately. Anything deleted shows up here so you can bring it back.</p>
        ) : (
          <ul className="divide-y">
            {rows.slice(0, 20).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-stack py-row text-sm">
                <Badge variant="secondary">{KIND[r.entityType]}</Badge>
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                <span className="text-muted-foreground text-xs">
                  {r.deletedByName ?? "Someone"}, {formatDateTime(r.deletedAt)}
                </span>
                {r.restoredAt ? (
                  <Badge variant="success">Restored</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={restore.isPending}
                    onClick={() =>
                      restore.mutate(r.id, {
                        onSuccess: () => toast(`${KIND[r.entityType]} restored.`),
                        onError: (e) => toast(errorMessage(e)),
                      })
                    }
                  >
                    <RotateCcw /> Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
