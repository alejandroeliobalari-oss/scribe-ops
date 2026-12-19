#!/usr/bin/env node
/**
 * Chat load test (docs/adr/0060). Opens N live sockets as N scribes, sends messages into one
 * channel at a steady rate and measures send-to-seen time on every other socket.
 *
 * Local run (nothing leaves the machine):
 *   pnpm --filter @scribe-ops/api db:migrate:local
 *   node apps/api/scripts/chat-load.mjs setup --people 500 > /tmp/load.sql
 *   (cd apps/api && npx wrangler d1 execute scribe-ops --local --file /tmp/load.sql)
 *   pnpm --filter @scribe-ops/api dev            # in another terminal
 *   node apps/api/scripts/chat-load.mjs run --people 500 --rate 20 --seconds 30
 *
 * Against staging, pass --api https://roster-staging...workers.dev and --origin the same, after
 * loading the setup SQL there. Never run it against the live site.
 *
 * Targets (docs/performance.md): p95 send-to-seen under 250 ms; every socket gets every message.
 */
import { createHash } from "node:crypto";

const args = Object.fromEntries(
  process.argv.slice(3).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []),
);
const PEOPLE = Number(args.people ?? 200);
const API = args.api ?? "http://localhost:8787";
const ORIGIN = args.origin ?? "http://localhost:5173";
const ORG = args.org ?? "org_load";
const token = (i) => `load-token-${i}`;
const sha = (s) => createHash("sha256").update(s).digest("hex");

if (process.argv[2] === "setup") {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const out = [`INSERT OR IGNORE INTO orgs (id, name) VALUES (${q(ORG)}, 'Load test');`];
  for (let i = 0; i < PEOPLE; i++) {
    const u = `usr_load_${i}`;
    out.push(`INSERT OR IGNORE INTO users (id, org_id, email, name, role) VALUES (${q(u)}, ${q(ORG)}, ${q(`load${i}@load.test`)}, ${q(`Load ${i}`)}, 'scribe');`);
    out.push(`INSERT OR IGNORE INTO scribes (id, org_id, name, work_email, active, user_id) VALUES (${q(`scr_load_${i}`)}, ${q(ORG)}, ${q(`Load ${i}`)}, ${q(`load${i}@w.load.test`)}, 1, ${q(u)});`);
    out.push(`INSERT OR REPLACE INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (${q(sha(token(i)))}, ${q(u)}, ${Date.now() + 7 * 86_400_000}, ${Date.now()});`);
  }
  console.log(out.join("\n"));
  process.exit(0);
}

if (process.argv[2] !== "run") {
  console.error("Usage: chat-load.mjs setup|run [--people N] [--rate msgs/s] [--seconds S] [--api URL] [--origin URL]");
  process.exit(1);
}

const RATE = Number(args.rate ?? 10);
const SECONDS = Number(args.seconds ?? 20);
const auth = (i) => ({ authorization: `Bearer ${token(i)}`, "content-type": "application/json" });

// The Main chat: the first list call makes it.
const channels = await (await fetch(`${API}/api/portal/chat/channels`, { headers: auth(0) })).json();
const main = channels.find((c) => c.kind === "everyone" || c.kind === "client");
if (!main) throw new Error("No Main chat for the load test org");

const sentAt = new Map();
const seen = [];
let received = 0;
const sockets = [];
const wsBase = API.replace(/^http/, "ws");
await Promise.all(
  Array.from({ length: PEOPLE }, (_, i) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsBase}/live`, { headers: { ...auth(i), origin: ORIGIN } });
      ws.onopen = () => resolve();
      ws.onerror = (e) => reject(new Error(`socket ${i}: ${e.message ?? "error"}`));
      ws.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.t !== "chat.msg" || m.m.authorUserId === `usr_load_${i}`) return;
        const t0 = sentAt.get(m.m.sendKey);
        if (t0) seen.push(performance.now() - t0);
        received++;
      };
      sockets.push(ws);
    }),
  ),
);
console.log(`${sockets.length} sockets open. Sending ${RATE}/s for ${SECONDS}s to ${main.name}…`);

let sent = 0;
let failed = 0;
const total = RATE * SECONDS;
await new Promise((done) => {
  const timer = setInterval(() => {
    if (sent >= total) {
      clearInterval(timer);
      return done();
    }
    const i = sent % PEOPLE;
    const sendKey = `load${Date.now()}${sent}`.padEnd(16, "0");
    sentAt.set(sendKey, performance.now());
    sent++;
    fetch(`${API}/api/portal/chat/channels/${main.id}/messages`, { method: "POST", headers: auth(i), body: JSON.stringify({ body: `Load message ${sent}`, sendKey }) })
      .then((r) => r.ok || failed++)
      .catch(() => failed++);
  }, 1000 / RATE);
});
await new Promise((r) => setTimeout(r, 3000));
for (const ws of sockets) ws.close();

seen.sort((a, b) => a - b);
const p = (q) => (seen.length ? seen[Math.min(seen.length - 1, Math.floor(q * seen.length))].toFixed(0) : "-");
const expected = (sent - failed) * (PEOPLE - 1);
console.log(
  JSON.stringify(
    { people: PEOPLE, sent, failedSends: failed, deliveries: received, expectedDeliveries: expected, delivered: expected ? `${((100 * received) / expected).toFixed(1)}%` : "-", ms: { p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) } },
    null,
    2,
  ),
);
