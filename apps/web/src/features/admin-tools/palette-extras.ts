/** Extra command palette actions from other features (workstream 8). */
import { MessageCircleQuestion } from "lucide-react";
import { useNavigate } from "react-router";
import { useToast } from "@/components/toast";
import { useFlag } from "@/lib/flags";
import { ApiError, post } from "@/lib/api";
import type { PaletteExtra } from "./command-palette";

/** Verbs that make a query a change rather than a search, so "sam" still just finds Sam. */
const CHANGE = /\b(move|give|swap|switch|reassign|assign|put|take|open|unassign|cover|hand)\b/i;

/** True when the palette query reads like a change to propose (AI2). */
export const looksLikeCommand = (q: string) => q.trim().length >= 10 && q.includes(" ") && CHANGE.test(q);

interface CommandResult {
  status: "proposed" | "not_understood" | "patient_info";
  message: string | null;
  suggestionIds: string[];
}

export function usePaletteExtras(): PaletteExtra[] {
  const on = useFlag("command_bar");
  const toast = useToast();
  const navigate = useNavigate();
  if (!on) return [];
  return [
    {
      id: "ai-command",
      icon: MessageCircleQuestion,
      label: (q) => `Propose this change: “${q}”`,
      when: looksLikeCommand,
      run: (q) => {
        toast("Working out the change…");
        post<CommandResult>("/api/admin-tools/command", { text: q })
          .then((r) => {
            if (r.status !== "proposed") return toast(r.message ?? "I couldn't turn that into a change.", "error");
            const n = r.suggestionIds.length;
            toast(`${n} change${n === 1 ? "" : "s"} added to Suggested changes. Nothing has changed yet.`);
            navigate("/review");
          })
          .catch((e: unknown) => {
            const b = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
            toast(b?.message ?? "That didn't work. Try again.", "error");
          });
      },
    },
  ];
}
