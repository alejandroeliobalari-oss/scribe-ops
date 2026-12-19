/**
 * File drop (docs/adr/0057): a dashed area to drop a photo or PDF on, with a "Choose a file"
 * button for keyboards, phones and screen readers. Styles come from React Bits Pro's forms-7
 * dropzone (src/components/ui/pro.ts); checked first per the React Bits rule in CONTRIBUTING.
 * One file at a time; the parent keeps it.
 */
import { useId, useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dropzone, dropzoneActive } from "./pro";

export function FileDrop({
  file,
  onFile,
  accept,
  label = "Choose a file",
  hint,
  disabled,
  className,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  accept?: string;
  label?: string;
  /** e.g. "Photo or PDF, up to 10 MB." */
  hint?: string;
  disabled?: boolean;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [over, setOver] = useState(false);
  if (file) {
    return (
      <div className={cn("flex items-center gap-stack rounded-control border px-3 py-2 text-sm", className)}>
        <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{file.name}</span>
        <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${file.name}`} onClick={() => onFile(null)} disabled={disabled}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div
      className={cn(over ? dropzoneActive : dropzone, "flex flex-col items-center gap-stack px-4 py-5 text-center", disabled && "opacity-60", className)}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f && !disabled) onFile(f);
      }}
    >
      <Upload className="text-muted-foreground size-5" aria-hidden />
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
      <Button type="button" size="sm" variant="outline" disabled={disabled} aria-describedby={hint ? hintId : undefined} onClick={() => input.current?.click()}>
        {label}
      </Button>
      <p id={hintId} className="text-muted-foreground text-xs">
        {hint ? `${hint} ` : ""}Or drop it here.
      </p>
    </div>
  );
}
