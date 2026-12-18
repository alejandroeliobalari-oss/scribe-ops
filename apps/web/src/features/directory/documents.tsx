/**
 * Preference Document list, upload and download. Used by the admin Providers page and the
 * scribe Provider docs page. Owned by workstream: Directories, documents and metrics.
 */
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { PREFERENCE_DOCUMENT_MAX_BYTES, PREFERENCE_DOCUMENT_TYPES, type PreferenceDocument } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Button } from "@/components/ui/button";
import { API_URL, ApiError, del } from "@/lib/api";
import { errorMessage, formatBytes, formatDate } from "./shared";

async function uploadDocument(providerId: string, file: File): Promise<PreferenceDocument> {
  const form = new FormData();
  form.set("file", file);
  form.set("noPatientInfo", "true");
  // No content-type header: the browser sets the multipart boundary.
  const res = await fetch(`${API_URL}/api/documents/providers/${providerId}`, { method: "POST", body: form, credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return res.json();
}

/** Fetch with credentials (works when the API is on another origin), then save. */
export async function downloadDocument(doc: PreferenceDocument) {
  const res = await fetch(`${API_URL}/api/documents/${doc.id}/download`, { credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, null);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = doc.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DocumentList({ documents, canDelete }: { documents: PreferenceDocument[]; canDelete?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/documents/${id}`),
    onSuccess: () => toast("Document deleted."),
    onError: (e) => setError(errorMessage(e)),
  });
  if (documents.length === 0) return <p className="text-sm">No Preference Documents yet.</p>;
  return (
    <div className="grid gap-inner">
      {documents.map((d) => (
        <div key={d.id} className="flex items-center gap-stack rounded-control border px-2.5 py-1.5">
          <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{d.fileName}</div>
            <div className="text-muted-foreground text-xs">
              {formatBytes(d.sizeBytes)} · {formatDate(d.createdAt)}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Download"
            aria-label={`Download ${d.fileName}`}
            onClick={() => downloadDocument(d).catch((e) => setError(errorMessage(e)))}
          >
            <Download />
          </Button>
          {canDelete && (
            <Button
              variant="ghost"
              size="icon-sm"
              title="Delete"
              aria-label={`Delete ${d.fileName}`}
              loading={remove.isPending && remove.variables === d.id}
              onClick={async () => {
                const ok = await confirm({ title: `Delete ${d.fileName}?`, description: "Scribes can no longer open it. This can't be undone.", confirmLabel: "Delete document", destructive: true });
                if (ok) remove.mutate(d.id);
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      ))}
      {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
    </div>
  );
}

export function DocumentUpload({ providerId }: { providerId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const toast = useToast();
  const upload = useMutation({ mutationFn: (file: File) => uploadDocument(providerId, file), onSuccess: () => toast("Document uploaded.") });

  const onFile = (file: File | undefined) => {
    setLocalError(null);
    if (!file) return;
    if (file.size > PREFERENCE_DOCUMENT_MAX_BYTES) return setLocalError("That file is over 10 MB.");
    if (!(PREFERENCE_DOCUMENT_TYPES as readonly string[]).includes(file.type)) {
      return setLocalError("Upload a PDF, Word document, text file, PNG or JPEG.");
    }
    upload.mutate(file, { onSettled: () => input.current && (input.current.value = "") });
  };

  return (
    <div className="grid gap-stack">
      <NoPatientInfo />
      <label className="flex items-start gap-stack text-sm">
        <Checkbox className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        This file describes how the provider likes to work and contains no patient information.
      </label>
      <div className="flex flex-wrap items-center gap-stack">
        <input
          ref={input}
          type="file"
          className="hidden"
          accept={PREFERENCE_DOCUMENT_TYPES.join(",")}
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!confirmed}
          loading={upload.isPending}
          title={confirmed ? undefined : "Tick the box above first"}
          onClick={() => input.current?.click()}
        >
          <Upload /> {upload.isPending ? "Uploading…" : "Upload document"}
        </Button>
        <span className="text-muted-foreground text-xs">PDF, Word, text, PNG or JPEG, up to 10 MB</span>
      </div>
      {(localError || upload.isError) && <p role="alert" className="text-destructive text-xs">{localError ?? errorMessage(upload.error)}</p>}
    </div>
  );
}
