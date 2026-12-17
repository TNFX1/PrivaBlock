// Build dist/firefox and dist/chromium from src/.
//   node tools/build.mjs [--offline] [firefox|chromium]
// Chromium: every list in src/core/lists.js is downloaded (cached in .cache/lists; --offline reuses
// the cache), converted to a static declarativeNetRequest ruleset and a cosmetic-rule file.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseList, badfiltersOf } from "../src/core/filters.js";
import { listToRules } from "../src/core/dnr.js";
import { LISTS, PROFILES, DEFAULT_PROFILE } from "../src/core/lists.js";
import { scriptletData, handoffCode, scriptletShards } from "../src/core/scriptlets.js";

const root = new URL("..", import.meta.url).pathname;
const args = process.argv.slice(2);
const offline = args.includes("--offline");
const browsers = args.filter((a) => !a.startsWith("--"));
const targets = browsers.length ? browsers : ["firefox", "chromium"];
const { version } = JSON.parse(await readFile(`${root}package.json`, "utf8"));

async function copySources(browser, out) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const dir of ["core", "content", "ui", "icons", "_locales", "redirects", "lists", browser]) await cp(`${root}src/${dir}`, `${out}/${dir}`, { recursive: true });
  await rm(`${out}/${browser}/manifest.json`);
  // One copy of the IMA stand-in: the redirect file is also the google-ima scriptlet's body.
  const main = `${out}/content/scriptlets-main.js`;
  const ima = await readFile(`${root}src/redirects/google-ima.js`, "utf8");
  const code = (await readFile(main, "utf8")).replace(/"google-ima"\(\) \{\}, \/\/ @inline redirects\/google-ima\.js/, () => `"google-ima"() {\n${ima}\n    },`);
  if (!code.includes("class Listeners")) throw new Error("google-ima scriptlet: inline marker not found");
  await writeFile(main, code);
  const manifest = JSON.parse(await readFile(`${root}src/${browser}/manifest.json`, "utf8"));
  manifest.version = version;
  return manifest;
}

async function listText(id, url) {
  if (url.startsWith("/")) return readFile(`${root}src${url}`, "utf8"); // shipped with the extension
  const cache = `${root}.cache/lists/${id}.txt`;
  if (offline && existsSync(cache)) return readFile(cache, "utf8");
  if (offline) throw new Error(`--offline: ${id} is not cached yet`);
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await mkdir(`${root}.cache/lists`, { recursive: true });
      await writeFile(cache, text);
      return text;
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
  // A list server that is down (filters.adtidy.org often is) shouldn't fail the build when a copy is cached.
  if (existsSync(cache)) {
    console.warn(`  ${id}: download failed (${lastError.message}), using the cached copy`);
    return readFile(cache, "utf8");
  }
  throw new Error(`${id}: ${lastError.message}`);
}

async function buildChromiumRulesets(out, manifest) {
  await mkdir(`${out}/rulesets`);
  await mkdir(`${out}/cosmetic`);
  await mkdir(`${out}/scriptlets`);
  const counts = {};
  const parsedLists = {};
  const texts = {};
  for (const [id, { url }] of Object.entries(LISTS)) texts[id] = await listText(id, url);
  // $badfilter cancels a filter whichever bundled list has it (as uBO does across its lists).
  const badfilters = new Set();
  for (const text of Object.values(texts)) badfiltersOf(text, badfilters);
  for (const [id, text] of Object.entries(texts)) parsedLists[id] = parseList(text, id, badfilters);
  // Scriptlet exceptions of every bundled list go into every list's handoff script: an exception only
  // ever turns a call off, and the lists are enabled one by one.
  const scriptletExceptions = Object.values(parsedLists).flatMap((p) => p.scriptletExceptions);
  for (const [id, parsed] of Object.entries(parsedLists)) {
    const built = listToRules(parsed);
    const { skipped } = built;
    // Regex rules stay out of the static rulesets: one Chromium refuses (its RE2 memory cap, which can't be
    // checked here) makes the whole extension fail to load. The worker adds them as dynamic rules, each
    // checked with isRegexSupported first.
    const rules = built.rules.filter((r) => !r.condition.regexFilter);
    const regexRules = built.rules.filter((r) => r.condition.regexFilter).map(({ id: _, ...r }) => r);
    await writeFile(`${out}/rulesets/${id}.json`, JSON.stringify(rules));
    const slim = (r) => ({ hosts: r.hosts, excludedHosts: r.excludedHosts, selector: r.selector, ...(r.procedural ? { procedural: r.procedural } : {}), ...(r.generic ? { generic: true } : {}) });
    // What the service worker needs beside the rulesets: cosmetic rules (generic ones too), $popup filters
    // and @@…$generichide-style exceptions.
    await writeFile(`${out}/cosmetic/${id}.json`, JSON.stringify({
      cosmetic: parsed.cosmetic.map(slim), exceptions: parsed.cosmeticExceptions.map(slim),
      popups: parsed.popups, popupExceptions: parsed.popupExceptions, hideExceptions: parsed.hideExceptions,
      // $removeparam lines as text: they hold RegExps, and the worker turns them into dynamic rules
      removeparamText: texts[id].split(/\r?\n/).filter((l) => /\$(?:.*,)?(?:removeparam|queryprune)(?:[=,]|$)/.test(l)).join("\n"),
      // $urlskip lines as text too: the worker sends such links' tabs straight to the real address
      urlskipText: texts[id].split(/\r?\n/).filter((l) => /\$(?:.*,)?urlskip(?:[=,]|$)/.test(l)).join("\n"),
      regexRules,
    }));
    const shards = scriptletShards(scriptletData(parsed.scriptlets, scriptletExceptions));
    for (const [i, shard] of shards.entries()) await writeFile(`${out}/scriptlets/${id}-${i}.js`, handoffCode(shard.data));
    counts[id] = {
      scriptletShards: shards.map((s) => s.matches), // shard i of list id is scriptlets/<id>-<i>.js
      rules: parsed.network.length + parsed.hosts.length + parsed.exceptions.length, dnr: rules.length, cosmetic: parsed.cosmetic.length, skipped: skipped + parsed.unsupported,
      // the background counts matched rules as "blocked" only when they aren't allow (exception) rules
      allowIds: rules.filter((r) => r.action.type === "allow" || r.action.type === "allowAllRequests").map((r) => r.id),
    };
    console.log(`  ${id.padEnd(16)} ${String(rules.length).padStart(7)} DNR rules  ${String(parsed.cosmetic.length).padStart(6)} cosmetic  ${String(parsed.scriptlets.length).padStart(5)} scriptlets  ${counts[id].skipped} skipped`);
  }
  await writeFile(`${out}/rulesets/counts.json`, JSON.stringify(counts));
  manifest.declarative_net_request.rule_resources = Object.keys(LISTS).map((id) => ({
    id, enabled: PROFILES[DEFAULT_PROFILE].includes(id), path: `rulesets/${id}.json`,
  }));
}

// Firefox downloads its lists itself; the default ones also ship in the package so a new install
// blocks before the first download (and without network). Refreshed from the network right after.
async function bundleStarterLists(out) {
  const ids = Object.keys(LISTS).filter((id) => !LISTS[id].url.startsWith("/") && (PROFILES[DEFAULT_PROFILE].includes(id) || LISTS[id].lang));
  await mkdir(`${out}/lists/starter`, { recursive: true });
  for (const id of ids) await writeFile(`${out}/lists/starter/${id}.txt`, await listText(id, LISTS[id].url));
  await writeFile(`${out}/lists/starter/index.json`, JSON.stringify({ built: Date.now(), ids }));
  console.log(`  starter lists: ${ids.join(", ")}`);
}

function zip(dir, file) {
  try {
    execFileSync("zip", ["-qr", file, "."], { cwd: dir });
    console.log(`  → ${file}`);
  } catch {
    console.log("  (zip not available: package skipped)");
  }
}

for (const browser of targets) {
  const out = `${root}dist/${browser}`;
  console.log(`${browser} ${version}`);
  const manifest = await copySources(browser, out);
  if (browser === "chromium") await buildChromiumRulesets(out, manifest);
  else await bundleStarterLists(out);
  await writeFile(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  zip(out, `${root}dist/privablock-${browser}-${version}.zip`);
}
