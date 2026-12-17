import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import { dumpDatabase, sqlValue } from "./backup";

let t: Awaited<ReturnType<typeof testD1>>;
beforeAll(async () => {
  t = await testD1();
  const run = (sql: string) => t.DB.prepare(sql).run();
  await run(`INSERT INTO orgs (id, name) VALUES ('org_a', 'A team'), ('org_b', 'B''s team')`);
  await run(`INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_a', 'org_a', 'a@x.com', 'Ann', 'senior_chief'), ('usr_b', 'org_b', 'b@x.com', 'Bo', 'senior_chief')`);
  await run(`INSERT INTO sessions (id, user_id, expires_at) VALUES ('sess_a', 'usr_a', 1), ('sess_b', 'usr_b', 1)`);
  await run(`INSERT INTO divisions (id, org_id, name) VALUES ('div_a', 'org_a', 'North'), ('div_b', 'org_b', 'South')`);
  await run(`INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_a', 'div_a'), ('usr_b', 'div_b')`);
}, 60_000);
afterAll(() => t?.dispose());

describe("sqlValue", () => {
  it("writes SQLite literals", () => {
    expect(sqlValue(null)).toBe("NULL");
    expect(sqlValue(3)).toBe("3");
    expect(sqlValue("it's")).toBe("'it''s'");
    expect(sqlValue(true)).toBe("1");
    expect(sqlValue([1, 255])).toBe("X'01ff'");
  });
});

describe("dumpDatabase", () => {
  it("dumps every table, deletes before inserts", async () => {
    const d = await dumpDatabase(t.DB);
    expect(d.sql).toContain(`INSERT INTO "orgs"`);
    expect(d.sql).toContain(`'B''s team'`);
    expect(d.sql).toContain(`INSERT INTO "sessions"`);
    expect(d.sql).not.toContain(`"d1_migrations"`);
    expect(d.sql.lastIndexOf("DELETE FROM")).toBeLessThan(d.sql.indexOf("INSERT INTO"));
  });

  it("restores into a fresh database", async () => {
    const d = await dumpDatabase(t.DB);
    const fresh = await testD1();
    try {
      for (const stmt of d.sql.split("\n").filter((l) => l && !l.startsWith("--"))) await fresh.DB.prepare(stmt).run();
      const n = await fresh.DB.prepare("SELECT count(*) AS n FROM manager_divisions").first<{ n: number }>();
      expect(n?.n).toBe(2);
    } finally {
      await fresh.dispose();
    }
  }, 60_000);

  it("an org's download holds only that org, and no sessions", async () => {
    const d = await dumpDatabase(t.DB, { orgId: "org_a" });
    expect(d.sql).toContain("'org_a'");
    expect(d.sql).not.toContain("org_b");
    expect(d.sql).not.toContain("div_b");
    expect(d.sql).not.toContain("sess_a");
    expect(d.sql).toContain(`INSERT INTO "manager_divisions"`);
    expect(d.sql).not.toContain("DELETE FROM");
  });
});
