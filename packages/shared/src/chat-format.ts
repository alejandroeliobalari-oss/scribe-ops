/**
 * Chat formatting (docs/adr/0063). Messages are stored as the plain text people typed, with a few
 * marks most chat apps understand:
 *
 *   **bold** or *bold*   _italic_   ~strike~ or ~~strike~~   `code`   ```code block```
 *   - bullet (or * or •)   1. numbered   > quote   [words](https://link)   bare https:// links
 *
 * parseChat() turns a message into blocks the web app draws as React elements (never as HTML), and
 * plainChat() drops the marks for previews, alerts and emails. Kept free of zod and small: the
 * chat screen and the API both use it (docs/performance.md).
 */

export type ChatInline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "b" | "i" | "s"; c: ChatInline[] }
  | { t: "link"; href: string; c: ChatInline[] };

export type ChatBlock =
  /** Lines of ordinary text; each inner array is one line. */
  | { t: "p"; lines: ChatInline[][] }
  | { t: "quote"; lines: ChatInline[][] }
  | { t: "ul"; items: ChatInline[][] }
  | { t: "ol"; start: number; items: ChatInline[][] }
  | { t: "pre"; v: string };

const BULLET = /^\s{0,3}[-*•]\s+(.*)$/;
const NUMBER = /^\s{0,3}(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}```/;

/**
 * One alternation, earliest match wins. A mark opens only after a space or punctuation and closes
 * only before one, so snake_case_words and 2*3*4 stay as they are.
 */
const INLINE = new RegExp(
  [
    /`([^`\n]+)`/.source,
    /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/.source,
    /(https?:\/\/[^\s<]*[^\s<.,:;"')\]!?*_~])/.source,
    /(?<![\w*])\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*(?![\w*])/.source,
    /(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/.source,
    /(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])/.source,
    /(?<![\w~])~~?(?=[^\s~])([^~\n]*?[^\s~])~~?(?![\w~])/.source,
  ].join("|"),
  "g",
);

function inline(text: string, depth = 0): ChatInline[] {
  const out: ChatInline[] = [];
  let at = 0;
  const push = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  const re = new RegExp(INLINE.source, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const inner = (s: string): ChatInline[] => (depth < 3 ? inline(s, depth + 1) : [{ t: "text", v: s }]);
    if (m[1] !== undefined) out.push({ t: "code", v: m[1] });
    else if (m[2] !== undefined) out.push({ t: "link", href: m[3]!, c: inner(m[2]) });
    else if (m[4] !== undefined) out.push({ t: "link", href: m[4], c: [{ t: "text", v: m[4] }] });
    else if (m[5] !== undefined) out.push({ t: "b", c: inner(m[5]) });
    else if (m[6] !== undefined) out.push({ t: "b", c: inner(m[6]) });
    else if (m[7] !== undefined) out.push({ t: "i", c: inner(m[7]) });
    else if (m[8] !== undefined) out.push({ t: "s", c: inner(m[8]) });
  }
  push(text.slice(at));
  return out;
}

export function parseChat(body: string): ChatBlock[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ChatBlock[] = [];
  const last = () => blocks[blocks.length - 1];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      // A code block runs to the closing ```; without one, the ``` line is ordinary text.
      const end = lines.findIndex((l, j) => j > i && FENCE.test(l));
      if (end > i) {
        const first = line.replace(FENCE, "");
        const body = [first, ...lines.slice(i + 1, end)].filter((l, j) => j > 0 || l.trim()).join("\n");
        blocks.push({ t: "pre", v: body });
        i = end;
        continue;
      }
    }
    let m = BULLET.exec(line);
    if (m) {
      const b = last();
      if (b?.t === "ul") b.items.push(inline(m[1]!));
      else blocks.push({ t: "ul", items: [inline(m[1]!)] });
      continue;
    }
    m = NUMBER.exec(line);
    if (m) {
      const b = last();
      if (b?.t === "ol") b.items.push(inline(m[2]!));
      else blocks.push({ t: "ol", start: Number(m[1]), items: [inline(m[2]!)] });
      continue;
    }
    m = QUOTE.exec(line);
    if (m) {
      const b = last();
      if (b?.t === "quote") b.lines.push(inline(m[1]!));
      else blocks.push({ t: "quote", lines: [inline(m[1]!)] });
      continue;
    }
    const b = last();
    if (b?.t === "p") b.lines.push(inline(line));
    else blocks.push({ t: "p", lines: [inline(line)] });
  }
  return blocks;
}

function plainInline(parts: ChatInline[]): string {
  return parts.map((p) => (p.t === "text" || p.t === "code" ? p.v : p.t === "link" ? plainInline(p.c) : plainInline(p.c))).join("");
}

/** The words without the marks: "• " for bullets, "1. " for numbers. For previews, alerts and emails. */
export function plainChat(body: string): string {
  return parseChat(body)
    .map((b) => {
      switch (b.t) {
        case "p":
        case "quote":
          return b.lines.map(plainInline).join("\n");
        case "ul":
          return b.items.map((i) => `• ${plainInline(i)}`).join("\n");
        case "ol":
          return b.items.map((i, n) => `${b.start + n}. ${plainInline(i)}`).join("\n");
        case "pre":
          return b.v;
      }
    })
    .join("\n");
}

// ---- Composer helpers: wrap the selection in marks, or turn lines into a list -------------------

export type ChatMark = "bold" | "italic" | "strike" | "code";
export const CHAT_MARKS: Record<ChatMark, string> = { bold: "**", italic: "_", strike: "~", code: "`" };

export interface Edit {
  text: string;
  start: number;
  end: number;
}

/** Wraps the selection in a mark, or takes the mark off when it's already there. Nothing selected: the marks go in with the caret between. */
export function toggleMark(e: Edit, mark: ChatMark): Edit {
  const m = CHAT_MARKS[mark];
  const { text, start, end } = e;
  if (text.slice(start - m.length, start) === m && text.slice(end, end + m.length) === m) {
    return { text: text.slice(0, start - m.length) + text.slice(start, end) + text.slice(end + m.length), start: start - m.length, end: end - m.length };
  }
  const sel = text.slice(start, end);
  if (sel.length > 2 * m.length && sel.startsWith(m) && sel.endsWith(m)) {
    const inner = sel.slice(m.length, -m.length);
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
  }
  // Marks hug the words: spaces at the edges of the selection stay outside.
  const lead = sel.length - sel.trimStart().length;
  const trail = sel.length - sel.trimEnd().length;
  const s = start + lead;
  const en = Math.max(s, end - trail);
  return { text: text.slice(0, s) + m + text.slice(s, en) + m + text.slice(en), start: s + m.length, end: en + m.length };
}

/** Adds a link around the selection, or at the caret. */
export function insertLink(e: Edit, words: string, url: string): Edit {
  const label = words.trim() || url;
  const piece = label === url ? url : `[${label.replace(/[[\]]/g, "")}](${url})`;
  const text = e.text.slice(0, e.start) + piece + e.text.slice(e.end);
  const at = e.start + piece.length;
  return { text, start: at, end: at };
}

/** Makes the selected lines a bulleted or numbered list, or plain lines again when they already are. */
export function toggleList(e: Edit, kind: "ul" | "ol"): Edit {
  const { text } = e;
  const from = text.lastIndexOf("\n", e.start - 1) + 1;
  const nl = text.indexOf("\n", Math.max(e.end - (e.end > e.start && text[e.end - 1] === "\n" ? 1 : 0), e.start));
  const to = nl === -1 ? text.length : nl;
  const lines = text.slice(from, to).split("\n");
  const re = kind === "ul" ? BULLET : NUMBER;
  const already = lines.every((l) => !l.trim() || re.test(l));
  const strip = (l: string) => {
    const b = BULLET.exec(l);
    if (b) return b[1]!;
    const n = NUMBER.exec(l);
    return n ? n[2]! : l;
  };
  let n = 0;
  const next = lines.map((l) => {
    if (already) return strip(l);
    if (!l.trim() && lines.length > 1) return l;
    n += 1;
    return `${kind === "ul" ? "- " : `${n}. `}${strip(l)}`;
  });
  const block = next.join("\n");
  const out = text.slice(0, from) + block + text.slice(to);
  return lines.length === 1 && e.start === e.end
    ? { text: out, start: from + block.length, end: from + block.length }
    : { text: out, start: from, end: from + block.length };
}

/**
 * New line inside a list: carries the list on ("- " or the next number). On an empty item it ends
 * the list instead. Null when the caret isn't on a list line.
 */
export function continueList(e: Edit): Edit | null {
  if (e.start !== e.end) return null;
  const from = e.text.lastIndexOf("\n", e.start - 1) + 1;
  const line = e.text.slice(from, e.start);
  const b = /^(\s{0,3}[-*•]\s+)(.*)$/.exec(line);
  const n = /^(\s{0,3})(\d{1,3})([.)]\s+)(.*)$/.exec(line);
  if (!b && !n) return null;
  const rest = b ? b[2]! : n![4]!;
  if (!rest.trim()) {
    const text = e.text.slice(0, from) + e.text.slice(e.start);
    return { text, start: from, end: from };
  }
  const prefix = b ? b[1]! : `${n![1]}${Number(n![2]) + 1}${n![3]}`;
  const text = `${e.text.slice(0, e.start)}\n${prefix}${e.text.slice(e.end)}`;
  const at = e.start + 1 + prefix.length;
  return { text, start: at, end: at };
}
