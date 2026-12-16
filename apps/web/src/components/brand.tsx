import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return <span className={cn("font-brand text-3xl leading-none font-bold tracking-tight", className)}>Roster</span>;
}
