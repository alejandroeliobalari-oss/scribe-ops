import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * tailwind-merge needs to know Roster's own tokens (index.css, docs/design/foundations.md),
 * or it takes `text-title-page` for a color and drops it next to `text-muted-foreground`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["title-card", "title-section", "title-page"],
      spacing: ["inner", "stack", "group", "control", "touch"],
      radius: ["control", "card", "sheet", "pill"],
      shadow: ["raised", "modal"],
      container: ["form", "reading", "page", "row"],
      font: ["title", "brand"],
    },
    classGroups: {
      z: [{ z: ["sticky", "tabbar", "panel", "dialog", "command", "toast"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
