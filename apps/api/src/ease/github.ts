/**
 * Files "Report a problem" (EVE5) as an issue in the change inbox (docs/inbox/TRIAGE.md): the
 * Change request labels and assignee, so the hourly sweep picks it up like one Ale filed.
 * Needs the optional GITHUB_INBOX_TOKEN secret (a fine-grained token with Issues: write on the
 * repository). Without it, or when GitHub doesn't answer in 8 seconds, the caller makes a Task.
 */
import type { Bindings } from "../env";

export const DEFAULT_INBOX_REPO = "alejandroeliobalari-oss/scribe-ops";
export const INBOX_LABELS = ["roster-inbox", "status: inbox"];
export const INBOX_ASSIGNEE = "alejandroeliobalari-oss";

export async function fileIssue(
  env: Pick<Bindings, "GITHUB_INBOX_TOKEN" | "GITHUB_INBOX_REPO">,
  issue: { title: string; body: string },
  fetcher: typeof fetch = fetch,
): Promise<{ number: number; url: string } | null> {
  const token = env.GITHUB_INBOX_TOKEN;
  if (!token) return null;
  const repo = env.GITHUB_INBOX_REPO || DEFAULT_INBOX_REPO;
  try {
    const res = await fetcher(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "roster-report-a-problem",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...issue, labels: INBOX_LABELS, assignees: [INBOX_ASSIGNEE] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { number?: number; html_url?: string };
    return typeof body.number === "number" && body.html_url ? { number: body.number, url: body.html_url } : null;
  } catch {
    return null;
  }
}
