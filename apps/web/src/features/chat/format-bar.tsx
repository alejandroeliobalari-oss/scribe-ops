/**
 * The composer's formatting bar and shortcuts (docs/adr/0063). Checked React Bits Pro first
 * (editor-1 "Rich text editor with a toolbar", chat-1): both are whole demo screens, and their bar
 * is ghost icon buttons, which the kit's Button and Tooltip already are, so nothing new was added.
 * Layout from Slack and Teams (bar along the top of the box), via Mobbin.
 *
 * The bar edits the text's marks (**bold** and so on), so what you type is what's stored; the
 * message shows formatted once sent.
 */
import { useId, useState } from "react";
import { Bold, Code, Italic, Link2, List, ListOrdered, Strikethrough } from "lucide-react";
import type { ChatMark } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl+";

type Shortcut = ChatMark | "link" | "ul" | "ol";

/** Which formatting a key press asks for, if any: ⌘B, ⌘I, ⌘⇧X, ⌘E, ⌘⇧U (link), ⌘⇧8, ⌘⇧7. */
export function formatShortcut(e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): Shortcut | null {
  if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (!e.shiftKey) return k === "b" ? "bold" : k === "i" ? "italic" : k === "e" ? "code" : null;
  if (k === "x") return "strike";
  if (k === "u") return "link";
  if (e.code === "Digit8" || k === "*" || k === "8") return "ul";
  if (e.code === "Digit7" || k === "&" || k === "7") return "ol";
  return null;
}

export function FormatBar({
  open,
  onMark,
  onList,
  onLink,
}: {
  /** Phones: shown only once opened with the Aa button. Computers always show it. */
  open: boolean;
  onMark: (m: ChatMark) => void;
  onList: (k: "ul" | "ol") => void;
  onLink: () => void;
}) {
  const t = useT();
  const items: { label: string; keys: string; icon: typeof Bold; run: () => void }[] = [
    { label: t("Bold"), keys: `${mod}B`, icon: Bold, run: () => onMark("bold") },
    { label: t("Italic"), keys: `${mod}I`, icon: Italic, run: () => onMark("italic") },
    { label: t("Strikethrough"), keys: `${mod}${mac ? "⇧" : "Shift+"}X`, icon: Strikethrough, run: () => onMark("strike") },
    { label: t("Link"), keys: `${mod}${mac ? "⇧" : "Shift+"}U`, icon: Link2, run: onLink },
    { label: t("Bulleted list"), keys: `${mod}${mac ? "⇧" : "Shift+"}8`, icon: List, run: () => onList("ul") },
    { label: t("Numbered list"), keys: `${mod}${mac ? "⇧" : "Shift+"}7`, icon: ListOrdered, run: () => onList("ol") },
    { label: t("Code"), keys: `${mod}E`, icon: Code, run: () => onMark("code") },
  ];
  return (
    <div role="toolbar" aria-label={t("Formatting")} className={cn("flex-wrap items-center gap-px border-b px-1.5 py-1", open ? "flex" : "hidden md:flex")}>
      {items.map((it, i) => (
        <span key={it.label} className={cn("contents", (i === 3 || i === 6) && "[&>*:first-child]:ml-1.5")}>
          <Tooltip content={`${it.label} (${it.keys})`}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground size-7"
              aria-label={it.label}
              // Keep the words selected in the box while clicking.
              onMouseDown={(e) => e.preventDefault()}
              onClick={it.run}
            >
              <it.icon />
            </Button>
          </Tooltip>
        </span>
      ))}
    </div>
  );
}

/** Add a link: the words to show (prefilled with the selection) and the web address. */
export function LinkDialog({
  open,
  onOpenChange,
  words: initial,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  words: string;
  onAdd: (words: string, url: string) => void;
}) {
  const t = useT();
  const titleId = useId();
  const [words, setWords] = useState(initial);
  const [url, setUrl] = useState("");
  const full = /^https?:\/\//i.test(url.trim()) ? url.trim() : url.trim() ? `https://${url.trim()}` : "";
  const valid = !!full && !/\s/.test(full) && URL.canParse(full);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <form
        className="grid gap-group"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onAdd(words, full);
          onOpenChange(false);
        }}
      >
        <DialogHeader>
          <DialogTitle id={titleId}>{t("Add link")}</DialogTitle>
          <DialogDescription>{t("Only web links (https) work in chat.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-inner">
          <Label htmlFor="chat-link-words">{t("Text")}</Label>
          <Input id="chat-link-words" value={words} onChange={(e) => setWords(e.target.value)} maxLength={200} placeholder={t("e.g. the time off form")} />
        </div>
        <div className="grid gap-inner">
          <Label htmlFor="chat-link-url">{t("Link")}</Label>
          <Input id="chat-link-url" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} required autoFocus placeholder="https://" />
        </div>
        <DialogFooter>
          <Button type="submit" disabled={!valid}>
            {t("Add link")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
