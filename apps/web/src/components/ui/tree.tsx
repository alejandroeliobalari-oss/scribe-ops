/**
 * Tree (docs/adr/0056): a nested list you can open, close and move through with the keyboard,
 * styled from React Bits Pro's list-12 file tree (rows, selected fill, turning caret). Up and Down
 * move, Right opens or goes to the first child, Left closes or goes to the parent, Home and End
 * jump, Enter or Space selects (WAI-ARIA tree pattern). One row is in the Tab order at a time.
 */
import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { disclosureCaret, itemMeta, itemRow, itemRowInteractive, itemRowSelected } from "./pro";

export interface TreeItem {
  id: string;
  label: React.ReactNode;
  /** Plain text for type-ahead and the accessible name when `label` isn't a string. */
  text: string;
  /** Small text at the end of the row (counts). */
  meta?: React.ReactNode;
  /** Something before the meta, like a level badge. */
  badge?: React.ReactNode;
  children?: TreeItem[];
}

interface Row {
  item: TreeItem;
  depth: number;
  parentId: string | null;
  posInSet: number;
  setSize: number;
}

function flatten(items: TreeItem[], open: Set<string>, depth = 0, parentId: string | null = null, out: Row[] = []): Row[] {
  items.forEach((item, i) => {
    out.push({ item, depth, parentId, posInSet: i + 1, setSize: items.length });
    if (item.children?.length && open.has(item.id)) flatten(item.children, open, depth + 1, item.id, out);
  });
  return out;
}

function allIds(items: TreeItem[], out: string[] = []): string[] {
  for (const i of items) {
    if (i.children?.length) out.push(i.id);
    if (i.children) allIds(i.children, out);
  }
  return out;
}

export function Tree({
  items,
  selectedId,
  onSelect,
  label,
  className,
}: {
  items: TreeItem[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Names the tree for screen readers. */
  label: string;
  className?: string;
}) {
  // Everything starts open: org trees are small and people want to see the whole shape.
  const [closed, setClosed] = React.useState<Set<string>>(new Set());
  const open = React.useMemo(() => new Set(allIds(items).filter((id) => !closed.has(id))), [items, closed]);
  const rows = React.useMemo(() => flatten(items, open), [items, open]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const active = rows.find((r) => r.item.id === activeId) ?? rows.find((r) => r.item.id === selectedId) ?? rows[0];
  const refs = React.useRef<Record<string, HTMLDivElement | null>>({});

  const focus = (id: string) => {
    setActiveId(id);
    refs.current[id]?.focus();
  };
  const toggle = (id: string, to?: boolean) =>
    setClosed((c) => {
      const n = new Set(c);
      const isOpen = !n.has(id);
      if (to ?? !isOpen) n.delete(id);
      else n.add(id);
      return n;
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!active) return;
    const i = rows.indexOf(active);
    const hasKids = !!active.item.children?.length;
    const isOpen = open.has(active.item.id);
    const go = (r: Row | undefined) => r && focus(r.item.id);
    switch (e.key) {
      case "ArrowDown":
        go(rows[i + 1]);
        break;
      case "ArrowUp":
        go(rows[i - 1]);
        break;
      case "Home":
        go(rows[0]);
        break;
      case "End":
        go(rows[rows.length - 1]);
        break;
      case "ArrowRight":
        if (hasKids && !isOpen) toggle(active.item.id, true);
        else if (hasKids) go(rows[i + 1]);
        break;
      case "ArrowLeft":
        if (hasKids && isOpen) toggle(active.item.id, false);
        else if (active.parentId) go(rows.find((r) => r.item.id === active.parentId));
        break;
      case "Enter":
      case " ":
        onSelect?.(active.item.id);
        break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key)) {
          const k = e.key.toLowerCase();
          go([...rows.slice(i + 1), ...rows.slice(0, i + 1)].find((r) => r.item.text.toLowerCase().startsWith(k)));
          break;
        }
        return;
    }
    e.preventDefault();
  };

  return (
    <div role="tree" aria-label={label} onKeyDown={onKeyDown} className={cn("grid", className)}>
      {rows.map((r) => {
        const hasKids = !!r.item.children?.length;
        const isOpen = open.has(r.item.id);
        const selected = r.item.id === selectedId;
        return (
          <div
            key={r.item.id}
            ref={(el) => {
              refs.current[r.item.id] = el;
            }}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-posinset={r.posInSet}
            aria-setsize={r.setSize}
            aria-expanded={hasKids ? isOpen : undefined}
            aria-selected={selected}
            tabIndex={r === active ? 0 : -1}
            onFocus={() => setActiveId(r.item.id)}
            onClick={() => {
              setActiveId(r.item.id);
              onSelect?.(r.item.id);
            }}
            style={{ paddingInlineStart: `calc(var(--spacing) * ${2 + r.depth * 6})` }}
            className={cn(itemRow, "group rounded-md pe-3 flex-nowrap", selected ? itemRowSelected : itemRowInteractive)}
          >
            {hasKids ? (
              <button
                type="button"
                tabIndex={-1}
                aria-hidden
                className="-m-1 grid size-6 place-items-center rounded"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(r.item.id);
                }}
              >
                <ChevronRight className={cn(disclosureCaret, "size-4")} />
              </button>
            ) : (
              <span className="size-4 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate">{r.item.label}</span>
            {r.item.badge}
            {r.item.meta != null && <span className={itemMeta}>{r.item.meta}</span>}
          </div>
        );
      })}
    </div>
  );
}
