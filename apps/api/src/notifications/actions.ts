/**
 * One-tap Approve/Deny on a notification (COM2, docs/adr/0033). Each action is a plain POST to an
 * endpoint the manager pages already use, so the bell, the phone notification and the Approvals
 * page all go through the same checks (scope, "already handled" 409s).
 */
import type { NotificationAction } from "@scribe-ops/shared";

/** `${base}/approve` and `${base}/deny`, e.g. approvalActions("/api/time-cards/tcc_1"). */
export function approvalActions(base: string, labels: { approve?: string; deny?: string } = {}): NotificationAction[] {
  return [
    { action: "approve", title: labels.approve ?? "Approve", path: `${base}/approve` },
    { action: "deny", title: labels.deny ?? "Deny", path: `${base}/deny` },
  ];
}
