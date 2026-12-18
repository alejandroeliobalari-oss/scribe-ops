/** Task rules (docs/adr/0037): each manager's own rules that add tasks, and the Gmail they read. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TaskRuleActivity, TaskRuleInboxView, TaskRuleInput, TaskRuleTestResult, TaskRuleView } from "@scribe-ops/shared";
import { api, del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export interface RuleOptions {
  scribes: { id: string; name: string }[];
  providers: { id: string; name: string }[];
  sites: { id: string; name: string }[];
  /** Chiefs a senior role can give a rule's tasks to; empty for everyone else. */
  assignees: { id: string; name: string }[];
}

export const useTaskRules = () => useQuery({ queryKey: liveKey("task_rule"), queryFn: () => get<TaskRuleView[]>("/api/task-rules") });
export const useRuleOptions = () => useQuery({ queryKey: ["task-rules", "options"], queryFn: () => get<RuleOptions>("/api/task-rules/options"), staleTime: 60_000 });
export const useRuleInbox = () => useQuery({ queryKey: ["task-rules", "inbox"], queryFn: () => get<TaskRuleInboxView>("/api/task-rules/inbox") });

export const useRuleActivity = (id: string, enabled: boolean) =>
  useQuery({ queryKey: [...liveKey("task_rule"), id, "activity"], queryFn: () => get<TaskRuleActivity[]>(`/api/task-rules/${id}/activity`), enabled });

export interface AiWatch {
  /** On when either box is on. */
  enabled: boolean;
  email: boolean;
  chat: boolean;
  ruleId: string | null;
  chatRuleId: string | null;
  /** Leadership addresses and @domains beyond the managers on the Roster team. */
  leaders: string[];
  perDay: number;
}
export const useAiWatch = () => useQuery({ queryKey: [...liveKey("task_rule"), "ai-watch"], queryFn: () => get<AiWatch>("/api/task-rules/ai-watch") });

export function useTaskRuleMutations() {
  const qc = useQueryClient();
  const onSettled = () => qc.invalidateQueries({ queryKey: liveKey("task_rule") });
  return {
    save: useMutation({
      mutationFn: ({ id, input }: { id: string | null; input: TaskRuleInput }) => (id ? patch(`/api/task-rules/${id}`, input) : post<{ id: string }>("/api/task-rules", input)),
      onSettled,
    }),
    toggle: useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => patch(`/api/task-rules/${id}`, { enabled }), onSettled }),
    aiWatch: useMutation({ mutationFn: (body: { enabled?: boolean; email?: boolean; chat?: boolean; leaders?: string[] }) => api<AiWatch>("/api/task-rules/ai-watch", { method: "PUT", body: JSON.stringify(body) }), onSettled }),
    reorder: useMutation({ mutationFn: (ids: string[]) => post("/api/task-rules/reorder", { ids }), onSettled }),
    remove: useMutation({ mutationFn: (id: string) => del(`/api/task-rules/${id}`), onSettled }),
    test: useMutation({ mutationFn: (input: TaskRuleInput) => post<TaskRuleTestResult>("/api/task-rules/test", input) }),
    disconnect: useMutation({ mutationFn: () => del("/api/task-rules/google"), onSettled: () => qc.invalidateQueries({ queryKey: ["task-rules", "inbox"] }) }),
  };
}
