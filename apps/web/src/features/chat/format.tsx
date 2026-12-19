/**
 * Draws a chat message's formatting (docs/adr/0063): bold, italic, strike, code, code blocks,
 * lists, quotes and links. Built as React elements from parseChat(), never as HTML, so a message
 * can't inject anything. Links open in a new tab and only web (https/http) links are made.
 */
import { Fragment, useMemo } from "react";
import { parseChat, type ChatInline } from "@scribe-ops/shared";
import { cn } from "@/lib/utils";

function Inline({ parts }: { parts: ChatInline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        switch (p.t) {
          case "text":
            return <Fragment key={i}>{p.v}</Fragment>;
          case "code":
            return (
              <code key={i} className="rounded-sm bg-black/10 px-1 py-px font-mono text-[0.9em] dark:bg-white/15">
                {p.v}
              </code>
            );
          case "b":
            return (
              <strong key={i} className="font-semibold">
                <Inline parts={p.c} />
              </strong>
            );
          case "i":
            return (
              <em key={i}>
                <Inline parts={p.c} />
              </em>
            );
          case "s":
            return (
              <s key={i}>
                <Inline parts={p.c} />
              </s>
            );
          case "link":
            return (
              <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                <Inline parts={p.c} />
              </a>
            );
        }
      })}
    </>
  );
}

function Lines({ lines }: { lines: ChatInline[][] }) {
  return (
    <>
      {lines.map((l, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          <Inline parts={l} />
        </Fragment>
      ))}
    </>
  );
}

/** A message's words, formatted. */
export function ChatText({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseChat(text), [text]);
  return (
    <div className={cn("space-y-1 break-words [overflow-wrap:anywhere]", className)}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "p":
            return (
              <p key={i}>
                <Lines lines={b.lines} />
              </p>
            );
          case "quote":
            return (
              <blockquote key={i} className="border-l-2 border-current/40 pl-2 opacity-90">
                <Lines lines={b.lines} />
              </blockquote>
            );
          case "ul":
            return (
              <ul key={i} className="list-disc space-y-0.5 pl-5">
                {b.items.map((it, j) => (
                  <li key={j}>
                    <Inline parts={it} />
                  </li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} start={b.start} className="list-decimal space-y-0.5 pl-6">
                {b.items.map((it, j) => (
                  <li key={j}>
                    <Inline parts={it} />
                  </li>
                ))}
              </ol>
            );
          case "pre":
            return (
              <pre key={i} className="overflow-x-auto rounded-md bg-black/10 px-2 py-1.5 font-mono text-[0.85em] leading-snug whitespace-pre dark:bg-white/15">
                <code>{b.v}</code>
              </pre>
            );
        }
      })}
    </div>
  );
}
