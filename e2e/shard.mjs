#!/usr/bin/env node
/**
 * Prints the spec files for one part of the browser suite: node shard.mjs 2/6
 *
 * Playwright's own --shard can put a file's desktop and phone runs on different machines, but some
 * specs rely on the desktop run going first in the same database. This keeps each file whole and
 * hands files out, biggest first, to the part with the fewest tests so far. Every file goes to
 * exactly one part, so new specs need no setup here.
 */
import { execFileSync } from "node:child_process";

const [part, parts] = (process.argv[2] ?? "").split("/").map(Number);
if (!(part >= 1 && part <= parts)) {
  console.error("Usage: node shard.mjs <part>/<parts>, for example 2/6");
  process.exit(1);
}
const out = execFileSync("npx", ["playwright", "test", "--list", "--reporter=json"], { cwd: import.meta.dirname, encoding: "utf8", maxBuffer: 1 << 28 });
const count = (suite) => (suite.specs ?? []).reduce((n, s) => n + s.tests.length, 0) + (suite.suites ?? []).reduce((n, s) => n + count(s), 0);
const files = JSON.parse(out).suites.map((s) => ({ file: `tests/${s.file}`, tests: count(s) }));
files.sort((a, b) => b.tests - a.tests || (a.file < b.file ? -1 : 1));
const bins = Array.from({ length: parts }, () => ({ tests: 0, files: [] }));
for (const f of files) {
  const least = bins.reduce((a, b) => (b.tests < a.tests ? b : a));
  least.tests += f.tests;
  least.files.push(f.file);
}
console.log(bins[part - 1].files.sort().join("\n"));
