/**
 * Pieces shared by the Scribes and Providers directories (UI round 3, W6):
 * call and text buttons (DIR5), site chips that wrap (DIR4), quick filter chips (DIR3),
 * edit-in-place cells (PPL5) and saved views kept on this device (PPL8).
 */
import * as React from "react";
import { Bookmark, Check, MessageSquare, Pencil, Phone, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Tag } from "@/components/ui/status-badge";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** DIR5: call and text buttons for a phone number. Big enough for a thumb. */
export function ContactButtons({ phone, name, className }: { phone: string | null | undefined; name: string; className?: string }) {
  if (!phone) return null;
  const tel = phone.replace(/[^\d+]/g, "");
  return (
    <span className={cn("inline-flex gap-inner", className)}>
      <Button asChild variant="outline" size="icon-sm" className="pointer-coarse:size-11">
        <a href={`tel:${tel}`} aria-label={`Call ${name}`}>
          <Phone />
        </a>
      </Button>
      <Button asChild variant="outline" size="icon-sm" className="pointer-coarse:size-11">
        <a href={`sms:${tel}`} aria-label={`Text ${name}`}>
          <MessageSquare />
        </a>
      </Button>
    </span>
  );
}

/** DIR4: every site as a chip that wraps; past `max`, a "+2" chip lists the rest. */
export function SiteChips({ names, max = 2, empty = "None" }: { names: string[]; max?: number; empty?: string }) {
  if (!names.length) return <span className="text-muted-foreground">{empty}</span>;
  const shown = names.slice(0, max);
  const rest = names.slice(max);
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((n) => (
        <Tag key={n}>{n}</Tag>
      ))}
      {rest.length > 0 && (
        <Tooltip content={rest.join(", ")}>
          <span tabIndex={0} className="text-muted-foreground inline-flex rounded-md border px-1.5 py-0.5 text-xs" aria-label={`and ${rest.join(", ")}`}>
            +{rest.length}
          </span>
        </Tooltip>
      )}
    </span>
  );
}

/** DIR3: a quick filter that toggles on and off. */
export function FilterChip({ on, onToggle, children }: { on: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={cn(
        "rounded-pill inline-flex h-8 items-center gap-1 border px-3 text-sm transition-colors pointer-coarse:h-9",
        on ? "selected border-brand/40" : "hover:bg-accent text-foreground",
      )}
    >
      {on && <Check className="size-3.5" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * PPL5: a table cell you can change without opening the editor. Shows the value with a pencil;
 * the pencil (or Enter on it) swaps in the field. Enter or leaving the field saves, Esc cancels.
 */
export function InlineEdit({
  label,
  value,
  display,
  type = "text",
  options,
  disabled,
  onSave,
}: {
  /** e.g. "Phone for Sam Rivera". */
  label: string;
  value: string;
  display: React.ReactNode;
  type?: "text" | "tel" | "date" | "select";
  options?: { value: string; label: string }[];
  disabled?: boolean;
  onSave: (next: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [busy, setBusy] = React.useState(false);
  const done = React.useRef(false);
  if (disabled) return <>{display}</>;
  const commit = async (v = draft) => {
    if (done.current) return;
    done.current = true;
    if (v.trim() === value) return setEditing(false);
    setBusy(true);
    try {
      await onSave(v.trim());
      setEditing(false);
    } catch {
      done.current = false;
    } finally {
      setBusy(false);
    }
  };
  if (!editing)
    return (
      <span className="group/edit inline-flex max-w-full items-center gap-inner">
        <span className="min-w-0">{display}</span>
        <button
          type="button"
          aria-label={`Change ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            done.current = false;
            setDraft(value);
            setEditing(true);
          }}
          className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-control mouse-only:opacity-0 mouse-only:group-hover/row:opacity-100 mouse-only:group-focus-within/row:opacity-100 mouse-only:focus-visible:opacity-100 pointer-coarse:size-9"
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
      </span>
    );
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") (done.current = true), setEditing(false);
    if (e.key === "Enter") (e.preventDefault(), void commit());
  };
  return (
    <span className="inline-flex items-center gap-inner" onClick={(e) => e.stopPropagation()}>
      {type === "select" ? (
        <select
          aria-label={label}
          autoFocus
          disabled={busy}
          value={draft}
          onKeyDown={keys}
          onChange={(e) => (setDraft(e.target.value), void commit(e.target.value))}
          onBlur={() => setEditing(false)}
          className="bg-background h-8 rounded-control border px-2 text-sm"
        >
          {options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <Input
          aria-label={label}
          autoFocus
          type={type}
          disabled={busy}
          value={draft}
          onKeyDown={keys}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          className="h-8 w-40 text-sm"
        />
      )}
      {type === "date" && draft && (
        <button
          type="button"
          aria-label={`Clear ${label}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (setDraft(""), void commit(""))}
          className="text-muted-foreground hover:bg-accent inline-flex size-7 items-center justify-center rounded-control"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </span>
  );
}

// ---- Saved views (PPL8) --------------------------------------------------------------

export interface SavedView<F> {
  id: string;
  name: string;
  filters: F;
  /** Built-in views can't be deleted. */
  builtIn?: boolean;
}

const viewsKey = (page: string) => `roster.views.${page}`;

/** Views saved on this device for one page, plus the page's built-in ones. */
export function useSavedViews<F>(page: string, builtIn: SavedView<F>[]) {
  const [mine, setMine] = React.useState<SavedView<F>[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(viewsKey(page)) ?? "[]") as SavedView<F>[];
    } catch {
      return [];
    }
  });
  const persist = (next: SavedView<F>[]) => {
    setMine(next);
    try {
      localStorage.setItem(viewsKey(page), JSON.stringify(next));
    } catch {
      /* private mode: the view lasts until reload */
    }
  };
  return {
    views: [...builtIn.map((v) => ({ ...v, builtIn: true })), ...mine],
    save: (name: string, filters: F) => persist([...mine.filter((v) => v.name !== name), { id: `v${Date.now()}`, name, filters }]),
    remove: (id: string) => persist(mine.filter((v) => v.id !== id)),
  };
}

/**
 * The views as a row of chips. Picking one applies its filters; the active view is the one whose
 * filters equal the page's. "Save view" names the current filters.
 */
export function SavedViewsBar<F>({
  views,
  current,
  onApply,
  onSave,
  onRemove,
  canSave,
}: {
  views: SavedView<F>[];
  current: F;
  onApply: (f: F) => void;
  onSave: (name: string) => void;
  onRemove: (id: string) => void;
  /** False when no filter is on, so there's nothing to save. */
  canSave: boolean;
}) {
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState("");
  const same = (a: F, b: F) => JSON.stringify(a) === JSON.stringify(b);
  const mine = views.filter((v) => !v.builtIn);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Saved views">
      <Bookmark className="text-muted-foreground size-4" aria-hidden />
      {views.map((v) => (
        <FilterChip key={v.id} on={same(v.filters, current)} onToggle={() => onApply(v.filters)}>
          {v.name}
        </FilterChip>
      ))}
      {canSave && !views.some((v) => same(v.filters, current)) && (
        <Button variant="ghost" size="sm" onClick={() => (setName(""), setNaming(true))}>
          <Plus /> Save view
        </Button>
      )}
      {mine.length > 0 && (
        <Menu label="Manage saved views">
          {mine.map((v) => (
            <MenuItem key={v.id} destructive onSelect={() => onRemove(v.id)}>
              Delete “{v.name}”
            </MenuItem>
          ))}
        </Menu>
      )}
      <Dialog open={naming} onOpenChange={setNaming} aria-labelledby="save-view-title">
        <form
          className="grid gap-group"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onSave(name.trim());
            setNaming(false);
          }}
        >
          <DialogHeader>
            <DialogTitle id="save-view-title">Save these filters as a view</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="grid gap-inner">
              <Label htmlFor="view-name">Name</Label>
              <Input id="view-name" autoFocus maxLength={40} placeholder="e.g. Leaving soon in North" value={name} onChange={(e) => setName(e.target.value)} />
              <p className="text-muted-foreground text-xs">Saved on this device.</p>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setNaming(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </div>
  );
}

/** Whether the screen is phone-sized (under 768px), following resizes. */
export function useIsPhone() {
  return useMedia("(max-width: 767px)");
}

/**
 * Whether list and editor sit side by side: from 600px, so tablets and unfolded foldables get two
 * panes too (TAB3). Below it editors open as dialogs, or as their own page on a phone.
 */
export function useIsWide() {
  return useMedia("(min-width: 600px)");
}

function useMedia(query: string) {
  const [on, setOn] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setOn(mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [query]);
  return on;
}
