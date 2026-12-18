/** A Scribe's profile photo (POR11, docs/adr/0027), or their initials when there is none. */
import { useState } from "react";
import { API_URL } from "@/lib/api";
import { cn } from "@/lib/utils";

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

export function ScribeAvatar({ name, photoUrl, size = "md", className }: { name: string; photoUrl: string | null | undefined; size?: "sm" | "md" | "lg"; className?: string }) {
  const [broken, setBroken] = useState(false);
  const dim = size === "sm" ? "size-8 text-xs" : size === "lg" ? "size-20 text-xl" : "size-10 text-sm";
  return (
    <span aria-hidden className={cn("bg-avatar text-avatar-foreground inline-flex shrink-0 items-center justify-center overflow-hidden rounded-pill font-semibold", dim, className)}>
      {photoUrl && !broken ? (
        <img src={`${API_URL}${photoUrl}`} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setBroken(true)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
