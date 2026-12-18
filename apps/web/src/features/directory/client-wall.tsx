/**
 * PPL10: the wall between clients, drawn instead of described. Managers above the line see across
 * it by role; scribes on each side see only their own client (docs/adr/0035).
 */
import { BrickWall, Building2, Eye, Users } from "lucide-react";
import { cn } from "@/lib/utils";

export function ClientWallDiagram({ names = ["University of Miami", "Baptist Health"], className }: { names?: [string, string] | string[]; className?: string }) {
  const [a, b] = [names[0] ?? "Client A", names[1] ?? "Client B"];
  return (
    <figure className={cn("grid gap-stack", className)} aria-labelledby="wall-caption">
      <div className="grid gap-inner text-sm">
        <Tier icon={Eye} title="Senior Account Manager" note="Sees every client" />
        <Tier icon={Eye} title="Senior Chief Scribes" note="See the clients ticked for them" />
        <Tier icon={Eye} title="Chief Scribes" note="See their own divisions" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-stack" aria-hidden>
        <ClientBox name={a} />
        <div className="bg-muted text-muted-foreground rounded-control flex w-9 flex-col items-center justify-center gap-1 border border-dashed py-2">
          <BrickWall className="size-4" />
          <span className="text-xs [writing-mode:vertical-rl]">Wall</span>
        </div>
        <ClientBox name={b} />
      </div>
      <figcaption id="wall-caption" className="text-sm">
        Scribes of {a} never see {b}'s shifts, directory or chats, and the other way round. Announcements still reach everyone.
      </figcaption>
    </figure>
  );
}

function Tier({ icon: Icon, title, note }: { icon: typeof Eye; title: string; note: string }) {
  return (
    <div className="bg-card rounded-control flex flex-wrap items-center gap-x-stack gap-y-0.5 border px-3 py-2">
      <Icon className="text-brand size-4" aria-hidden />
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground text-xs">{note}</span>
    </div>
  );
}

function ClientBox({ name }: { name: string }) {
  return (
    <div className="bg-card rounded-card grid gap-inner border p-3 text-sm">
      <div className="flex items-center gap-inner font-medium">
        <Building2 className="text-brand size-4 shrink-0" />
        <span className="min-w-0 truncate">{name}</span>
      </div>
      <div className="text-muted-foreground text-xs">Sites, divisions, providers</div>
      <div className="flex items-center gap-inner text-xs">
        <Users className="size-3.5" /> Its scribes and home chat
      </div>
    </div>
  );
}
