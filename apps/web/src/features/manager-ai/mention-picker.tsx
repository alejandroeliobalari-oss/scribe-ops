/**
 * Mention a manager (COM5, docs/adr/0031): typing "@" in a Shift Comment, Task or Chat box opens a
 * short list of managers; picking one writes "@Full Name ". The server finds the mentions in the
 * text, so a name typed out in full works too, with no picker.
 */
import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { mentionQueryAt, type Mentionable } from "@scribe-ops/shared";
import { cn } from "@/lib/utils";
import { useMentionable } from "./api";

type Field = HTMLInputElement | HTMLTextAreaElement;

/** kind: a one-line input becomes an ARIA combobox; a textarea can't take that role, so it only gets the list. */
/**
 * people: who can be picked. Default: every manager. Chat passes everyone reading the channel,
 * Scribes included (inbox #53).
 */
export function useMentionPicker(
  value: string,
  setValue: (v: string) => void,
  ref: RefObject<Field | null>,
  kind: "input" | "textarea" = "input",
  people?: { data?: Mentionable[] },
) {
  const listId = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const q = cursor === null ? null : mentionQueryAt(value, cursor);
  const managers = useMentionable(!people && value.includes("@"));
  const list = people ?? managers;
  const matches = useMemo(() => {
    if (!q || !list.data) return [];
    const needle = q.query.toLowerCase();
    return list.data.filter((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(needle)) || p.name.toLowerCase().startsWith(needle)).slice(0, 6);
  }, [q, list.data]);
  const open = !!q && matches.length > 0 && closedAt !== `${q.start}:${value}`;

  const pick = (p: Mentionable) => {
    if (!q || cursor === null) return;
    const next = `${value.slice(0, q.start)}@${p.name} ${value.slice(cursor)}`;
    setValue(next);
    const at = q.start + p.name.length + 2;
    setCursor(at);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(at, at);
    });
  };

  const track = (e: { currentTarget: Field }) => {
    setCursor(e.currentTarget.selectionStart);
    setActive(0);
  };

  /** Call first in the field's onKeyDown; returns true when the picker used the key. */
  const onKeyDown = (e: KeyboardEvent<Field>): boolean => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick(matches[Math.min(active, matches.length - 1)]!);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setClosedAt(`${q!.start}:${value}`);
      return true;
    }
    return false;
  };

  const fieldProps = {
    onSelect: track,
    onKeyUp: (e: KeyboardEvent<Field>) => {
      if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) track(e);
    },
    onClick: track,
    ...(kind === "input"
      ? {
          role: "combobox" as const,
          "aria-autocomplete": "list" as const,
          "aria-expanded": open,
          "aria-controls": open ? listId : undefined,
          "aria-activedescendant": open ? `${listId}-${Math.min(active, matches.length - 1)}` : undefined,
        }
      : {}),
  };

  const popup = open ? (
    <ul id={listId} role="listbox" aria-label={people ? "Mention someone" : "Mention a manager"} className="bg-popover text-popover-foreground absolute z-command mt-1 w-64 max-w-full overflow-hidden rounded-control border shadow-raised">
      {matches.map((p, i) => (
        <li
          key={p.userId}
          id={`${listId}-${i}`}
          role="option"
          aria-selected={i === active}
          className={cn("cursor-pointer px-3 py-2 text-sm", i === active && "bg-accent text-accent-foreground")}
          onMouseDown={(e) => {
            e.preventDefault();
            pick(p);
          }}
        >
          @{p.name}
        </li>
      ))}
    </ul>
  ) : null;

  return { fieldProps, onKeyDown, popup, open };
}

export const MENTION_HINT = "Type @ to mention a manager.";
