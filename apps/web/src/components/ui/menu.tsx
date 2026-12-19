import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { ghostButton, kbd, menuItem, menuItemDanger, menuLabel, menuPopup, menuSeparator, secondaryButton, typeLabel } from "./pro";
import { hidePopover, placeFloating, showPopover, useLongPress, type Placement } from "@/lib/floating";

/**
 * CMP9: a dropdown menu for a row's secondary actions, so rows stop showing every action as its own
 * icon button. Keyboard: arrows move, Home/End jump, Enter or Space runs, Esc closes and returns
 * focus. Clicking outside closes it (the browser's popover light dismiss).
 *
 *   <Menu label="Actions for Sam Rivera">
 *     <MenuItem onSelect={edit}>Edit</MenuItem>
 *     <MenuSeparator />
 *     <MenuItem destructive onSelect={remove}>Remove</MenuItem>
 *   </Menu>
 *
 * PHO long-press: `useContextMenu()` opens the same menu where a finger holds (e.g. on a shift chip).
 */
interface MenuCtx {
  close: () => void;
}
const Ctx = React.createContext<MenuCtx | null>(null);

export interface MenuHandle {
  openAt: (point: { clientX: number; clientY: number }) => void;
  close: () => void;
}

export const Menu = React.forwardRef<
  MenuHandle,
  {
    /** Accessible name of the trigger, e.g. "More actions for Sam Rivera". */
    label: string;
    /** Custom trigger content; default is a ⋯ icon button. Pass `null` for a long-press-only menu. */
    trigger?: React.ReactNode;
    triggerClassName?: string;
    placement?: Placement;
    children: React.ReactNode;
  }
>(function Menu({ label, trigger, triggerClassName, placement = "bottom-end", children }, handle) {
  const id = React.useId();
  const btn = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];

  const anchorAt = React.useRef<DOMRect | null>(null);
  const close = React.useCallback((refocus = true) => {
    hidePopover(list.current);
    if (refocus && btn.current?.isConnected) btn.current.focus();
  }, []);
  React.useImperativeHandle(handle, () => ({
    openAt: (p) => {
      anchorAt.current = new DOMRect(p.clientX, p.clientY, 0, 0);
      showPopover(list.current);
    },
    close: () => close(false),
  }));
  /** Opening (by the trigger or openAt): place next to the anchor and focus the first item. */
  const onToggle = (e: React.SyntheticEvent) => {
    const state = (e.nativeEvent as ToggleEvent).newState;
    setOpen(state === "open");
    if (state !== "open" || !list.current) {
      anchorAt.current = null;
      return;
    }
    const anchor = anchorAt.current ?? btn.current;
    if (anchor) placeFloating(list.current, anchor, placement);
    requestAnimationFrame(() => items()[0]?.focus());
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      all[(n + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") close(false);
    else if (e.key.length === 1) {
      // Type-ahead: jump to the next item starting with that letter.
      const k = e.key.toLowerCase();
      const n = all.findIndex((el, j) => j > i && el.textContent?.trim().toLowerCase().startsWith(k));
      const m = n >= 0 ? n : all.findIndex((el) => el.textContent?.trim().toLowerCase().startsWith(k));
      if (m >= 0) go(m);
    }
  };

  return (
    <Ctx.Provider value={{ close: () => close() }}>
      {trigger !== null && (
        <button
          ref={btn}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          aria-label={trigger ? undefined : label}
          popoverTarget={id}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              showPopover(list.current);
            }
          }}
          className={cn(
            trigger
              ? cn(secondaryButton, typeLabel, "h-9 gap-1.5 rounded-control px-3 pointer-coarse:h-11")
              : cn(ghostButton, "text-muted-foreground size-8 rounded-control pointer-coarse:size-11"),
            "aria-expanded:bg-neutral-900/9 dark:aria-expanded:bg-neutral-100/9",
            triggerClassName,
          )}
        >
          {trigger ?? <MoreHorizontal className="size-4" aria-hidden />}
        </button>
      )}
      <div
        ref={list}
        id={id}
        role="menu"
        aria-label={label}
        popover="auto"
        onToggle={onToggle}
        onKeyDown={onKeyDown}
        // React Bits Pro App UI menu (docs/adr/0054).
        className={cn(menuPopup, "inset-auto m-0 min-w-44")}
      >
        {children}
      </div>
    </Ctx.Provider>
  );
});

export function MenuItem({
  onSelect,
  destructive,
  disabled,
  icon: Icon,
  shortcut,
  className,
  children,
}: {
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  shortcut?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ctx = React.useContext(Ctx);
  const run = () => {
    if (disabled) return;
    ctx?.close();
    onSelect();
  };
  return (
    <div
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      onClick={run}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          run();
        }
      }}
      className={cn(
        destructive ? menuItemDanger : menuItem,
        "cursor-pointer pointer-coarse:min-h-11",
        destructive
          ? "focus:bg-[oklch(94.5%_0.027_26)] dark:focus:bg-[oklch(29%_0.06_26)]"
          : "focus:bg-neutral-900/5 dark:focus:bg-neutral-100/5",
        className,
      )}
    >
      {Icon && <Icon className="size-4 shrink-0" />}
      <span className="flex-1">{children}</span>
      {shortcut && <kbd className={cn(kbd, "ml-4 font-sans pointer-coarse:hidden")}>{shortcut}</kbd>}
    </div>
  );
}

export function MenuSeparator() {
  return <div role="separator" className={menuSeparator} />;
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <div className={menuLabel}>{children}</div>;
}

/**
 * Long-press (touch) or right-click (mouse) opens a menu at that point (PHO "long-press a shift").
 *   const { ref, handlers } = useContextMenu();
 *   <div {...handlers}>…</div> <Menu ref={ref} label="Shift actions" trigger={null}>…</Menu>
 */
export function useContextMenu() {
  const ref = React.useRef<MenuHandle>(null);
  const long = useLongPress((p) => ref.current?.openAt(p));
  const handlers = React.useMemo(
    () => ({
      ...long,
      onContextMenu(e: React.MouseEvent) {
        e.preventDefault();
        ref.current?.openAt(e);
      },
    }),
    [long],
  );
  return { ref, handlers };
}
