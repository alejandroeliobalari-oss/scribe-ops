/**
 * CHT8: a template subject or body where {{placeholders}} show as chips with their plain name
 * ("Provider name"), not as raw codes in a typewriter font. The value stays plain text with
 * {{key}} codes, so templates, merge fields and the API are unchanged.
 *
 * It's a contentEditable box: chips can't be edited from inside (Backspace removes a whole chip),
 * typing "{{provider.name}}" by hand turns into a chip when you leave the field, and pasting
 * keeps only plain text.
 */
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export interface TemplateFieldHandle {
  /** Inserts a chip for this placeholder at the cursor (or at the end). */
  insert(key: string): void;
  focus(): void;
}

const TOKEN = /\{\{\s*([a-z_]+(?:\.[a-z_]+)*)\s*\}\}/g;
const HAS_TOKEN = /\{\{\s*[a-z_]+(?:\.[a-z_]+)*\s*\}\}/;
const ZWSP = "\u200b";

function chip(key: string, label: string | undefined): HTMLSpanElement {
  const el = document.createElement("span");
  el.contentEditable = "false";
  el.dataset.key = key;
  el.className = cn(
    "mx-px inline-flex items-center rounded-pill border px-1.5 align-baseline text-xs leading-5 font-medium whitespace-nowrap select-all",
    label ? "border-brand/30 bg-brand/10 text-foreground" : "border-warning/50 bg-warning/15 text-warning-foreground",
  );
  el.textContent = label ?? key;
  el.title = `{{${key}}}`;
  return el;
}

/** Builds the field's content from the plain value. */
function render(el: HTMLElement, value: string, labels: Record<string, string>) {
  el.replaceChildren();
  let last = 0;
  for (const m of value.matchAll(TOKEN)) {
    if (m.index! > last) el.append(document.createTextNode(value.slice(last, m.index)));
    el.append(chip(m[1]!, labels[m[1]!]));
    last = m.index! + m[0].length;
  }
  if (last < value.length) el.append(document.createTextNode(value.slice(last)));
  // A line break at the very end only shows if something follows it.
  if (value.endsWith("\n")) el.append(endBreak());
}

function endBreak() {
  const br = document.createElement("br");
  br.dataset.end = "1";
  return br;
}

/** Reads the plain value back: text as is, chips as {{key}}. */
function serialize(el: Node): string {
  let out = "";
  el.childNodes.forEach((n, i) => {
    if (n.nodeType === Node.TEXT_NODE) out += (n.nodeValue ?? "").replaceAll(ZWSP, "");
    else if (n instanceof HTMLElement) {
      if (n.dataset.key) out += `{{${n.dataset.key}}}`;
      else if (n.tagName === "BR") out += n.dataset.end ? "" : "\n";
      else if (n.tagName === "DIV" || n.tagName === "P") out += (i > 0 ? "\n" : "") + serialize(n);
      else out += serialize(n);
    }
  });
  return out;
}

function insertAtCaret(root: HTMLElement, nodes: Node[]) {
  const sel = window.getSelection();
  let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  if (!range || !root.contains(range.commonAncestorContainer)) {
    range = document.createRange();
    const end = root.lastChild instanceof HTMLElement && root.lastChild.dataset.end ? root.lastChild : null;
    if (end) range.setStartBefore(end);
    else range.selectNodeContents(root);
    range.collapse(!!end);
    if (!end) range.collapse(false);
  }
  range.deleteContents();
  const frag = document.createDocumentFragment();
  nodes.forEach((n) => frag.append(n));
  const last = nodes.at(-1)!;
  range.insertNode(frag);
  range.setStartAfter(last);
  range.collapse(true);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

export const TemplateField = forwardRef<
  TemplateFieldHandle,
  {
    id: string;
    value: string;
    onChange: (value: string) => void;
    labels: Record<string, string>;
    multiline?: boolean;
    onFocus?: () => void;
    "aria-labelledby"?: string;
    "aria-describedby"?: string;
    className?: string;
  }
>(function TemplateField({ id, value, onChange, labels, multiline = false, onFocus, className, ...aria }, ref) {
  const el = useRef<HTMLDivElement>(null);
  // The value the field last showed or produced: a different value means a change from outside.
  const shown = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!el.current || shown.current === value) return;
    render(el.current, value, labels);
    shown.current = value;
  }, [value, labels]);

  const emit = () => {
    if (!el.current) return;
    const v = serialize(el.current);
    shown.current = v;
    if (v !== value) onChange(v);
  };

  useImperativeHandle(ref, () => ({
    insert(key) {
      const root = el.current;
      if (!root) return;
      root.focus();
      insertAtCaret(root, [chip(key, labels[key]), document.createTextNode(ZWSP)]);
      emit();
    },
    focus() {
      el.current?.focus();
    },
  }));

  return (
    <div
      ref={el}
      id={id}
      role="textbox"
      aria-multiline={multiline}
      {...aria}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      tabIndex={0}
      onFocus={onFocus}
      onInput={emit}
      onBlur={() => {
        // Codes typed by hand become chips once you leave the field.
        const root = el.current;
        if (root && [...root.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && HAS_TOKEN.test(n.nodeValue ?? ""))) render(root, serialize(root), labels);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (!multiline || !el.current) return;
        const root = el.current;
        const atEnd = !(root.lastChild instanceof HTMLElement && root.lastChild.dataset.end);
        insertAtCaret(root, [document.createTextNode("\n")]);
        if (atEnd && serialize(root).endsWith("\n")) root.append(endBreak());
        emit();
      }}
      onPaste={(e) => {
        e.preventDefault();
        if (!el.current) return;
        let text = e.clipboardData.getData("text/plain");
        if (!multiline) text = text.replace(/\s*\n\s*/g, " ");
        insertAtCaret(el.current, [document.createTextNode(text)]);
        emit();
        // Pasted codes show as chips straight away.
        render(el.current, serialize(el.current), labels);
        const r = document.createRange();
        r.selectNodeContents(el.current);
        r.collapse(false);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(r);
      }}
      className={cn(
        "border-input bg-background focus-visible:border-ring w-full min-w-0 rounded-control border px-3 py-2 text-base break-words whitespace-pre-wrap outline-none md:text-sm",
        multiline ? "min-h-48 leading-6" : "min-h-10 overflow-x-auto whitespace-nowrap",
        className,
      )}
    />
  );
});
