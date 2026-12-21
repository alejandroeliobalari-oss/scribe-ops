/**
 * Owned by workstream: AI assistant. Scheduled work, run from the Worker's scheduled()
 * handler every 5 minutes: read the inbox, expire stale Suggestions, and (once an hour
 * during the US working day) send due LDA Requests.
 */
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { processInbox, expireStaleSuggestions } from "./inbox";
import { sendDueLdaRequests } from "./lda";
import { getSettings } from "./settings";
import type { AiRunner } from "./extract";
import { runAutoCloseTasks } from "./auto-close";
import { runAutomationRules } from "../automation/rules";
import { runTaskRules } from "../task-rules/engine";
import { orgRowsForRun } from "../ops/org-batch";

export const ASSISTANT_CRON = "*/5 * * * *";

/** 14:00-21:59 UTC is roughly 9 AM-5 PM US Eastern: LDA Requests land during the working day. */
export function isLdaSendWindow(now: Date): boolean {
  const h = now.getUTCHours();
  return h >= 14 && h < 22 && now.getUTCMinutes() < 5;
}

export async function runAssistantCron(env: Bindings, now = new Date()): Promise<void> {
  const orgs = await orgRowsForRun(env, "assistant");
  for (const { id: orgId } of orgs) {
    try {
      await expireStaleSuggestions(env, orgId, now);
      await processInbox(env, orgId, env.AI as unknown as AiRunner, now);
      await runAutoCloseTasks(env, orgId);
      await runAutomationRules(env, orgId, now);
      // Each manager's own Task rules (docs/adr/0037). Own try, so one bad inbox can't stop the LDA step.
      await runTaskRules(env, orgId, now).catch((e) => console.error("task rules failed for org", orgId, e));
      if (isLdaSendWindow(now)) {
        const settings = await getSettings(env, orgId);
        if (settings.ldaRequestsEnabled) await sendDueLdaRequests(env, orgId, now);
      }
    } catch (e) {
      console.error("assistant cron failed for org", orgId, e);
    }
  }
}
