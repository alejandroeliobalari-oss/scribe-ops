#!/usr/bin/env node
/**
 * Start-up size budget (docs/performance.md). After `vite build`, adds up what every visit must
 * download before Roster can draw anything: the entry script, the files index.html preloads with
 * it, and the stylesheet, gzipped as the browser receives them. Fails when that passes the budget
 * in size-budget.json. Run with `pnpm --filter @scribe-ops/web check:size`.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const budget = JSON.parse(fs.readFileSync(path.join(root, "size-budget.json"), "utf8"));
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const files = [
  ...[...html.matchAll(/<script type="module"[^>]*src="([^"]+)"/g)].map((m) => m[1]),
  ...[...html.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]),
];
const css = [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(dist, f))).length;
const kb = (n) => Math.round(n / 102.4) / 10;
const js = files.reduce((s, f) => s + gz(f), 0);
const style = css.reduce((s, f) => s + gz(f), 0);
console.log(`Start-up JavaScript: ${kb(js)} KB gzip in ${files.length} files (budget ${budget.startJsKb} KB)`);
console.log(`Start-up CSS: ${kb(style)} KB gzip (budget ${budget.startCssKb} KB)`);
let failed = false;
if (kb(js) > budget.startJsKb) {
  console.error(`Over budget: start-up JavaScript is ${kb(js)} KB. Load the new code on demand (routes/pages.ts) or raise the budget on purpose, saying why.`);
  failed = true;
}
if (kb(style) > budget.startCssKb) {
  console.error(`Over budget: start-up CSS is ${kb(style)} KB.`);
  failed = true;
}
process.exit(failed ? 1 : 0);
