#!/usr/bin/env node
/**
 * Downloads the React Bits Pro items Roster uses into apps/web/src/pro/ (git-ignored).
 *
 * Why: the React Bits Pro licence (v2.2, section 2.4) does not allow its source in a public
 * repository, and scribe-ops is public. So the source is fetched at build time with the licence key
 * and never committed (docs/adr/0053). Only the list of item names (pro.json) and a hash of each
 * downloaded file (pro.lock.json) live in git.
 *
 *   REACTBITS_LICENSE_KEY=... pnpm --filter @scribe-ops/web fetch:pro
 *   pnpm --filter @scribe-ops/web fetch:pro --update   # accept upstream changes, rewrite pro.lock.json
 *
 * Every `pnpm install` runs this, so it does nothing when src/pro/ already holds what a download
 * would write (src/pro/.stamp.json). --update always downloads.
 *
 * The key comes from the environment or apps/web/.env.local (git-ignored by *.local).
 * Without a key and with items listed, the script stops with a message; with no items it only
 * writes the empty theme file, so the app still builds.
 *
 * pro.json "styles" lists App UI blocks that are mined for their design system only. Every App UI
 * block is a whole demo screen, but they all share one set of class-string constants
 * (primaryButton, inputBox, menuPopup, tableCell...). The script collects the plain string constants
 * from those blocks into src/pro/app-ui.ts, and Roster's kit builds on them. No block code or block
 * dependency is installed for them. A name with two different values across blocks fails the fetch.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const WEB = path.resolve(import.meta.dirname, "..");
const OUT = path.join(WEB, "src", "pro");
const MANIFEST = path.join(WEB, "pro.json");
const LOCK = path.join(WEB, "pro.lock.json");
const BRIDGE = path.join(WEB, "src", "components", "ui", "pro.ts");
const STAMP = path.join(OUT, ".stamp.json");
// Same addresses `npx react-bits-pro init` writes into components.json.
const REGISTRY = "https://pro.reactbits.dev/api/r";
// Plain shadcn primitives a Pro item depends on (public, MIT). Same style as components.json.
const SHADCN = "https://ui.shadcn.com/r/styles/new-york-v4";
const UPDATE = process.argv.includes("--update");
// postinstall passes --soft: a missing key warns instead of failing the install (CI runs strict).
const SOFT = process.argv.includes("--soft");

function licenceKey() {
  if (process.env.REACTBITS_LICENSE_KEY) return process.env.REACTBITS_LICENSE_KEY.trim();
  const env = path.join(WEB, ".env.local");
  if (!existsSync(env)) return "";
  const line = readFileSync(env, "utf8").split("\n").find((l) => l.startsWith("REACTBITS_LICENSE_KEY="));
  return line ? line.slice("REACTBITS_LICENSE_KEY=".length).trim().replace(/^["']|["']$/g, "") : "";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, headers, tries = 4) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "roster-fetch-pro", ...headers } });
    if (res.ok) return res.json();
    // The registry asks for small batches; honour Retry-After on 429.
    if ((res.status === 429 || res.status >= 500) && i < tries) {
      const wait = Number(res.headers.get("retry-after")) || 2 ** i * 2;
      console.warn(`  ${res.status} from ${new URL(url).host}, waiting ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`The React Bits Pro registry refused the licence key (${res.status}) for ${url}.`);
    }
    throw new Error(`${res.status} ${res.statusText} for ${url}`);
  }
}

/** "@reactbits-pro/x", "x" (Pro by default), a shadcn name like "button", or a full URL. */
function source(name, key) {
  if (/^https?:\/\//.test(name)) {
    const pro = name.startsWith(REGISTRY);
    return { url: name, headers: pro ? { Authorization: `Bearer ${key}` } : {}, pro, id: name };
  }
  const m = name.match(/^@reactbits-(pro|starter)\/(.+)$/);
  if (m) return { url: `${REGISTRY}/${m[1]}/${m[2]}.json`, headers: { Authorization: `Bearer ${key}` }, pro: true, id: name };
  return { url: `${SHADCN}/${name}.json`, headers: {}, pro: false, id: `shadcn/${name}` };
}

/**
 * Pro files are written as shadcn would into a fresh app, so their imports say "@/components/ui/button".
 * Ours already have files at those paths with different APIs, so everything lands under src/pro/
 * and the imports are rewritten to match. `cn` is shared with Roster's (same signature).
 */
function rewriteImports(code) {
  return code
    .replace(/(["'])@\/lib\/utils\1/g, '"@/lib/utils"')
    .replace(/(["'])@\/components\/ui\//g, "$1@/pro/ui/")
    .replace(/(["'])@\/components\//g, "$1@/pro/components/")
    .replace(/(["'])@\/hooks\//g, "$1@/pro/hooks/")
    .replace(/(["'])@\/lib\/(?!utils\1)/g, "$1@/pro/lib/");
}

function targetFor(file) {
  const base = path.basename(file.target || file.path);
  const sub = file.path.includes("/") ? file.path.replace(/^(registry\/[^/]+\/|components\/|src\/)/, "") : base;
  switch (file.type) {
    case "registry:ui": return path.join("ui", base);
    case "registry:hook": return path.join("hooks", base);
    case "registry:lib": return path.join("lib", base);
    default: return path.join("components", sub.replace(/^(ui|blocks|components)\//, ""));
  }
}

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Everything in this repository that decides what the download writes. */
const inputsHash = () => sha([MANIFEST, LOCK, BRIDGE, import.meta.filename].map((f) => (existsSync(f) ? sha(readFileSync(f, "utf8")) : "")).join());

/** True when src/pro/ was written from the same inputs and none of its files were changed or lost since. */
function upToDate() {
  try {
    const stamp = JSON.parse(readFileSync(STAMP, "utf8"));
    return stamp.inputs === inputsHash() && Object.entries(stamp.files).every(([rel, h]) => sha(readFileSync(path.join(OUT, rel), "utf8")) === h);
  } catch {
    return false; // no stamp, or a file is gone
  }
}

async function main() {
  if (!UPDATE && upToDate()) {
    console.log("React Bits Pro: src/pro/ is up to date, nothing to download.");
    return;
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const items = manifest.items ?? [];
  const styleBlocks = manifest.styles ?? [];
  const lock = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, "utf8")) : { files: {} };
  const pkg = JSON.parse(readFileSync(path.join(WEB, "package.json"), "utf8"));
  const installed = { ...pkg.dependencies, ...pkg.devDependencies };

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const files = {};
  const css = { theme: {}, light: {}, dark: {} };
  const extraCss = [];
  const missingDeps = new Set();

  const styles = {}; // name -> { value, from }
  const conflicts = [];

  if (items.length || styleBlocks.length) {
    const key = licenceKey();
    if (!key && SOFT) {
      writeFileSync(path.join(OUT, "theme.css"), themeCss(css, extraCss));
      console.warn("fetch-pro: REACTBITS_LICENSE_KEY not set; React Bits Pro files not downloaded, so the web app will not build yet (docs/adr/0053).");
      return;
    }
    if (!key) {
      throw new Error(
        "pro.json lists React Bits Pro items but REACTBITS_LICENSE_KEY is not set.\n" +
          "Set it in the environment (CI: repository secret) or in apps/web/.env.local. See docs/adr/0053.",
      );
    }
    const seen = new Set();
    const queue = items.map((n) => (n.startsWith("@") || n.startsWith("http") ? n : `@reactbits-pro/${n}`));
    for (const name of styleBlocks) {
      const src = source(name.startsWith("@") ? name : `@reactbits-pro/${name}`, key);
      console.log(`  ${src.id} (styles)`);
      const item = await getJson(src.url, src.headers);
      await sleep(250);
      for (const d of item.registryDependencies ?? []) queue.push(d); // app-ui-theme: its CSS variables
      for (const f of item.files ?? []) {
        for (const [n, value] of stringConstants(f.content ?? "")) {
          const had = styles[n];
          if (!had) styles[n] = { value, from: name };
          else if (had.value !== value) conflicts.push(`${n} (${had.from} vs ${name})`);
        }
      }
    }
    while (queue.length) {
      const name = queue.shift();
      const src = source(name, key);
      if (seen.has(src.id)) continue;
      seen.add(src.id);
      console.log(`  ${src.id}`);
      const item = await getJson(src.url, src.headers);
      await sleep(250); // stay well inside the registry's rate limit
      for (const dep of item.dependencies ?? []) {
        const bare = dep.replace(/(?<=.)@[^@/]+$/, "");
        if (!installed[bare]) missingDeps.add(dep);
      }
      for (const d of item.registryDependencies ?? []) queue.push(d);
      for (const f of item.files ?? []) {
        const rel = targetFor(f);
        const content = /\.(t|j)sx?$/.test(rel) ? rewriteImports(f.content ?? "") : (f.content ?? "");
        files[rel] = content;
      }
      for (const mode of ["theme", "light", "dark"]) Object.assign(css[mode], item.cssVars?.[mode]);
      if (item.css) extraCss.push(item.css);
    }
  }

  for (const [rel, content] of Object.entries(files)) {
    const out = path.join(OUT, rel);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, content);
  }
  const theme = themeCss(css, extraCss);
  writeFileSync(path.join(OUT, "theme.css"), theme);
  if (conflicts.length) {
    throw new Error(`React Bits Pro App UI blocks disagree on these style names:\n  ${conflicts.join("\n  ")}`);
  }
  if (styleBlocks.length) {
    // Only the names the kit reads (src/components/ui/pro.ts), so Tailwind builds CSS for those
    // alone and the start-up CSS stays in budget.
    const bridge = readFileSync(BRIDGE, "utf8");
    const used = new Set([...bridge.matchAll(/(?<![\w-])pro\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
    const missing = [...used].filter((n) => !styles[n]);
    if (missing.length) throw new Error(`src/components/ui/pro.ts reads App UI styles no listed block has: ${missing.join(", ")}`);
    for (const n of Object.keys(styles)) if (!used.has(n)) delete styles[n];
    const code = appUiModule(styles);
    files["app-ui.ts"] = code;
    writeFileSync(path.join(OUT, "app-ui.ts"), code);
  }

  if (missingDeps.size) {
    throw new Error(
      `React Bits Pro items need packages that apps/web does not list. Add them (pnpm --filter @scribe-ops/web add ...) and commit:\n  ${[...missingDeps].join("\n  ")}`,
    );
  }

  // Hashes only: they show when upstream changes a file, without putting any source in git.
  const hashes = Object.fromEntries(Object.entries(files).sort().map(([rel, c]) => [rel, sha(c)]));
  if (UPDATE || !existsSync(LOCK)) {
    writeFileSync(LOCK, JSON.stringify({ items, files: hashes }, null, 2) + "\n");
    console.log(`Wrote ${path.relative(process.cwd(), LOCK)} (${Object.keys(hashes).length} files).`);
  } else {
    const changed = Object.keys({ ...hashes, ...lock.files }).filter((k) => hashes[k] !== lock.files[k]);
    if (changed.length) {
      throw new Error(
        `React Bits Pro files differ from pro.lock.json:\n  ${changed.join("\n  ")}\n` +
          "Check the change, then run fetch:pro --update and commit pro.lock.json.",
      );
    }
  }
  // Last, so a download that failed any check above is never taken as good.
  writeFileSync(STAMP, JSON.stringify({ inputs: inputsHash(), files: { ...hashes, "theme.css": sha(theme) } }));
  console.log(`React Bits Pro: ${Object.keys(files).length} files in src/pro/.`);
}

/** Top-level `const name = "...";` declarations whose value is one plain string literal. */
function stringConstants(code) {
  const out = [];
  for (const m of code.matchAll(/^const ([A-Za-z_$][\w$]*)\s*=\s*("(?:[^"\\\n]|\\.)*");$/gm)) {
    if (/^[a-z]/.test(m[1])) out.push([m[1], m[2]]);
  }
  return out;
}

function appUiModule(styles) {
  const names = Object.keys(styles).sort();
  return [
    "/* Generated by scripts/fetch-pro.mjs from React Bits Pro App UI blocks. Do not edit or commit. */",
    ...names.map((n) => `export const ${n}: string = ${styles[n].value};`),
    "",
  ].join("\n");
}

/** App UI blocks carry their own CSS variables; Roster maps them to its tokens in index.css. */
function themeCss(vars, extra) {
  const block = (sel, o) => {
    const entries = Object.entries(o);
    return entries.length ? `${sel} {\n${entries.map(([k, v]) => `  --${k}: ${v};`).join("\n")}\n}\n` : "";
  };
  return [
    "/* Generated by scripts/fetch-pro.mjs from React Bits Pro registry items. Do not edit or commit. */",
    block("@theme inline", vars.theme),
    block(":root", vars.light),
    block(".dark", vars.dark),
    ...extra.map((c) => (typeof c === "string" ? c : cssObject(c))),
  ].join("\n");
}

/** Registry `css` objects: { ":root": { "--x": "1px" } }, nested one level for at-rules. */
function cssObject(o) {
  return Object.entries(o ?? {})
    .map(([sel, body]) =>
      typeof body === "object"
        ? `${sel} {\n${Object.entries(body).map(([k, v]) => (typeof v === "object" ? cssObject({ [k]: v }) : `  ${k}: ${v};`)).join("\n")}\n}\n`
        : "",
    )
    .join("");
}

main().catch((e) => {
  console.error(`\nfetch-pro: ${e.message}`);
  process.exit(1);
});
