import { describe, expect, it } from "vitest";
import { TaskRuleConditions, TaskRuleInput, emailMatches, eventMatches, fillTaskTitle, safeSubject, taskRuleSentence, wordsMatch, type EmailFacts } from "./task-rules";

const cond = (c: Partial<TaskRuleConditions>) => TaskRuleConditions.parse(c);
const sam: EmailFacts = { fromEmail: "sam@x.org", fromName: "Sam", sender: { type: "scribe", id: "scr_sam", name: "Sam Rivera" }, subject: "Calling out sick tomorrow", body: "Sorry, I have the flu." };

describe("task rules", () => {
  it("matches words in any case, any or all", () => {
    expect(wordsMatch("Calling OUT sick", ["call out", "sick"], "any")).toBe(true);
    expect(wordsMatch("Calling out", ["sick", "flu"], "any")).toBe(false);
    expect(wordsMatch("sick with flu", ["sick", "flu"], "all")).toBe(true);
    expect(wordsMatch("sick", ["sick", "flu"], "all")).toBe(false);
    expect(wordsMatch("anything", [], "all")).toBe(true);
  });

  it("matches an email from a specific scribe with words in the subject", () => {
    const c = cond({ from: "scribes", scribeIds: ["scr_sam"], subjectWords: ["sick"] });
    expect(emailMatches(c, sam)).toBe(true);
    expect(emailMatches(c, { ...sam, sender: { type: "scribe", id: "scr_other", name: "Jo" } })).toBe(false);
    expect(emailMatches(c, { ...sam, subject: "Lunch?" })).toBe(false);
  });

  it("matches senders by kind and by address or domain", () => {
    expect(emailMatches(cond({ from: "any_provider" }), sam)).toBe(false);
    expect(emailMatches(cond({ from: "any_scribe" }), sam)).toBe(true);
    expect(emailMatches(cond({ from: "addresses", addresses: ["@x.org"] }), sam)).toBe(true);
    expect(emailMatches(cond({ from: "addresses", addresses: ["sam@x.org"] }), { ...sam, fromEmail: "pam@x.org" })).toBe(false);
  });

  it("looks in the subject or the body with any, and in both with all", () => {
    expect(emailMatches(cond({ subjectWords: ["urgent"], bodyWords: ["flu"] }), sam)).toBe(true);
    expect(emailMatches(cond({ subjectWords: ["urgent"], bodyWords: ["flu"], wordsMatch: "all" }), sam)).toBe(false);
    expect(emailMatches(cond({ subjectWords: ["sick"], bodyWords: ["flu"], wordsMatch: "all" }), sam)).toBe(true);
    // Without the body loaded, body words can't match.
    expect(emailMatches(cond({ bodyWords: ["flu"] }), { ...sam, body: undefined })).toBe(false);
  });

  it("filters events by scribe, provider and site", () => {
    const e = { scribeId: "scr_sam", providerId: "prv_1", siteId: "sit_1" };
    expect(eventMatches(cond({}), e)).toBe(true);
    expect(eventMatches(cond({ scribeIds: ["scr_sam"], siteIds: ["sit_1"] }), e)).toBe(true);
    expect(eventMatches(cond({ siteIds: ["sit_2"] }), e)).toBe(false);
    expect(eventMatches(cond({ providerIds: ["prv_1"] }), { ...e, providerId: null })).toBe(false);
  });

  it("refuses an email rule that would turn every email into a task", () => {
    const base = { name: "All mail", trigger: "email_received" as const, task: { title: "x" } };
    expect(TaskRuleInput.safeParse(base).success).toBe(false);
    expect(TaskRuleInput.safeParse({ ...base, conditions: { subjectWords: ["sick"] } }).success).toBe(true);
    expect(TaskRuleInput.safeParse({ ...base, conditions: { from: "scribes" } }).success).toBe(false);
    // Event rules need no conditions.
    expect(TaskRuleInput.safeParse({ name: "Call-outs", trigger: "call_out", task: { title: "x" } }).success).toBe(true);
  });

  it("fills task titles and keeps patient information out", () => {
    expect(fillTaskTitle("Email from {sender}: {subject}", { sender: "Sam Rivera", subject: "Out sick" })).toBe("Email from Sam Rivera: Out sick");
    expect(fillTaskTitle("Email from {sender}: {subject}", { sender: "Sam Rivera", subject: "" })).toBe("Email from Sam Rivera");
    expect(safeSubject("Schedule for next week")).toBe("Schedule for next week");
    expect(safeSubject("Pt John Smith DOB 04/12/1961")).toBe("");
  });

  it("reads as a sentence", () => {
    const names = (id: string) => ({ scr_sam: "Sam Rivera" })[id];
    const r = TaskRuleInput.parse({ name: "x", trigger: "email_received", conditions: { from: "scribes", scribeIds: ["scr_sam"], subjectWords: ["sick", "flu"] }, task: { title: "t", dueInDays: 0, notify: true } });
    expect(taskRuleSentence(r, names)).toBe("When an email from Sam Rivera arrives with “sick” or “flu” in the subject, add a task due the same day and notify me.");
    const e = TaskRuleInput.parse({ name: "x", trigger: "call_out", conditions: { siteIds: ["sit_1"] }, task: { title: "t" } });
    expect(taskRuleSentence(e)).toBe("When a scribe calls out (at 1 site), add a task.");
  });
});
