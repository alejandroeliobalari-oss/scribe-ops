/** Saved filters (ADM8): favourite calendar filters, one tap away. Kept per manager. */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bookmark, BookmarkPlus, X } from "lucide-react";
import { cleanViewParams, type SavedView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/toast";
import { del, post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { errorMessage } from "./lib";
import { useSavedViews } from "./api";

export function SavedViews({ params, onApply, suggestName }: { params: URLSearchParams; onApply: (qs: string) => void; suggestName: string }) {
  const views = useSavedViews();
  const toast = useToast();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const current = cleanViewParams(params.toString());
  const save = useMutation({
    mutationFn: () => post<SavedView>("/api/calendar/views", { name: name.trim(), params: current }),
    onSuccess: () => {
      setNaming(false);
      toast("Filter saved");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/calendar/views/${id}`) });
  const list = views.data ?? [];
  const saved = list.some((v) => v.params === current);
  const hasFilter = /(^|&)(site|provider|scribe)=/.test(current);
  if (!list.length && !hasFilter) return null;
  return (
    <div className="flex flex-wrap items-center gap-inner" aria-label="Saved filters" role="group">
      {list.map((v) => {
        const active = v.params === current;
        return (
          <span key={v.id} className={cn("inline-flex items-center rounded-pill border text-xs", active ? "border-primary bg-primary/10 text-primary" : "bg-card")}>
            <button type="button" className="inline-flex items-center gap-inner py-1 pr-1 pl-2.5" aria-pressed={active} onClick={() => onApply(v.params)}>
              <Bookmark className="size-3" aria-hidden /> {v.name}
            </button>
            <button type="button" className="hover:bg-accent mr-0.5 inline-flex size-5 items-center justify-center rounded-pill" aria-label={`Delete saved filter ${v.name}`} onClick={() => remove.mutate(v.id)}>
              <X className="size-3" />
            </button>
          </span>
        );
      })}
      {hasFilter && !saved && !naming && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          onClick={() => {
            setName(suggestName.slice(0, 40));
            setNaming(true);
          }}
        >
          <BookmarkPlus /> Save this filter
        </Button>
      )}
      {naming && (
        <form className="flex items-center gap-inner" onSubmit={(e) => (e.preventDefault(), name.trim() && save.mutate())}>
          <Input aria-label="Name for this filter" autoFocus maxLength={40} className="h-7 w-44 text-xs" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" className="h-7" loading={save.isPending}>Save</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setNaming(false)}>Cancel</Button>
        </form>
      )}
    </div>
  );
}
