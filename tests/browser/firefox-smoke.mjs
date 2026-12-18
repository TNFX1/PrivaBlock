// Firefox smoke test: a throwaway headless profile, the built extension installed over WebDriver BiDi,
// a local test page with real ad/tracker URLs, and screenshots of the UI pages.
//   npm run build && node tests/browser/firefox-smoke.mjs [--dark] [--shots DIR]
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { quillCount } from "../../src/core/quills.js";

const root = new URL("../..", import.meta.url).pathname;
const dark = process.argv.includes("--dark");
const shotsDir = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const UUID = "6f1b7c2e-0b9a-4c55-9a3e-5e2b4d1c0a01";
const BASE = `moz-extension://${UUID}`;
const PORT = 9333;
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  — ${detail}` : ""}`);
};

// ---- test page -------------------------------------------------------------------------------
const PAGE = `<!doctype html><title>t</title>
<div class="pb-hide-me">cosmetic target</div>
<script>window.pbHtmlFiltered = true;</script>
<div class="pb-proc">Sponsored content</div>
<div class="pb-generic-ad">generic</div><script src="/ima3.js"></script><div class="pb-pick-me" style="width:300px;height:60px;background:#eee">pick me</div><div class="pb-zap-me" style="width:300px;height:60px;background:#ddd">zap me</div><div id="onetrust-banner-sdk"><button id="onetrust-reject-all-handler" onclick="window.pbRejected = true">Reject all</button></div>
<script>
window.scriptletEarly = window.pbTest;
window.results = {};
function probe(name, tag, url) {
  const el = document.createElement(tag);
  el.onload = () => (results[name] = "loaded");
  el.onerror = () => (results[name] = "blocked");
  el.src = url;
  document.body.appendChild(el);
}
probe("tracker", "script", "https://static.hotjar.com/c/hotjar-1.js");
probe("tracker2", "script", "https://connect.facebook.net/en_US/fbevents.js");
probe("firstPartyImage", "img", "/pixel.png");
// a frame from another host with a tracker in it: the report must name this page's site, not the frame's
const frame = document.createElement("iframe");
frame.src = location.origin.replace("127.0.0.1", "localhost") + "/frame";
document.body.appendChild(frame);
</script>`;
const MY_FILTERS = ["127.0.0.1##.pb-hide-me", "127.0.0.1##.pb-proc:has-text(Sponsored)", "127.0.0.1##+js(set, pbTest, true)", "127.0.0.1##^script:has-text(pbHtmlFiltered)", "##.pb-generic-ad", "/ima3.js$script,redirect=google-ima.js,domain=127.0.0.1", "||127.0.0.1^$removeparam=pbtrack", "||strict-test.example^", "||127.0.0.1^*/goto?$urlskip=?to -base64,doc"].join("\n");
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let gpcSeen = null; // the Sec-GPC header of the last page request
const server = createServer((req, res) => {
  if (req.url === "/") gpcSeen = req.headers["sec-gpc"] ?? "";
  if (req.url === "/ima3.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.realIma = true;");
  if (req.url === "/pixel.png") return res.writeHead(200, { "content-type": "image/png" }).end(PIXEL);
  if (req.url === "/login") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><title>login</title><input type="password">');
  if (req.url === "/amp") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><html amp><link rel="canonical" href="/empty?canon=1"><title>amp</title>amp copy</html>');
  if (req.url === "/frame") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><script src="https://www.google-analytics.com/analytics.js"></script>');
  if (req.url === "/empty") return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>e</title>nothing to block");
  res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${server.address().port}/`;

// ---- Firefox ---------------------------------------------------------------------------------
const profile = await mkdtemp(`${tmpdir()}/pb-ff-`);
await writeFile(`${profile}/user.js`, [
  `user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ "@privablock": UUID }))});`,
  `user_pref("ui.systemUsesDarkTheme", ${dark ? 1 : 0});`,
  `user_pref("browser.shell.checkDefaultBrowser", false);`,
  `user_pref("network.dns.localDomains", "pb-http.example");`,
  `user_pref("datareporting.policy.dataSubmissionEnabled", false);`,
].join("\n"));
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${PORT}`], { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });

const ws = await (async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const sock = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
      await new Promise((ok, bad) => { sock.onopen = ok; sock.onerror = bad; });
      return sock;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("Firefox remote protocol not reachable");
})();
let nextId = 1;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
function bidi(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((ok, bad) => pending.set(id, (msg) => (msg.type === "error" ? bad(new Error(`${method}: ${msg.error} ${msg.message}`)) : ok(msg.result))));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await bidi("session.new", { capabilities: { alwaysMatch: { webSocketUrl: true } } });
  await bidi("webExtension.install", { extensionData: { type: "path", path: `${root}dist/firefox` } });
  const { context } = await bidi("browsingContext.create", { type: "tab" });
  await bidi("browsingContext.setViewport", { context, viewport: { width: 900, height: 900 } });
  const go = (url) => bidi("browsingContext.navigate", { context, url, wait: "complete" });
  const evaluate = async (expression, ctx = context) => (await bidi("script.evaluate", { expression, target: { context: ctx }, awaitPromise: true, resultOwnership: "none" })).result;
  const send = (type, data = {}, ctx = context) => evaluate(`browser.runtime.sendMessage(${JSON.stringify({ type, ...data })}).then(r => JSON.stringify(r))`, ctx).then((r) => JSON.parse(r.value));

  // Wait until the filter lists are downloaded and compiled.
  await go(`${BASE}/ui/settings.html`);
  let settings;
  for (let i = 0; i < 120; i++) {
    settings = await send("getSettings");
    if (settings.ruleCount > 1000 && !settings.loading) break;
    await sleep(1000);
  }
  check("filter lists load", settings.ruleCount > 1000, settings.ruleCount);
  check("built-in fixes list loads from the package", settings.lists?.privablockFixes?.ok && settings.lists.privablockFixes.source === "bundled", JSON.stringify(settings.lists?.privablockFixes));
  check("balanced profile is the default", settings.profile === "balanced");
  check("fingerprint protection is off by default", settings.fingerprint === false);

  // The popup and settings page re-render straight after a change: the reply must already reflect it.
  await send("setSiteEnabled", { site: "example.com", enabled: false });
  const afterSwitch = await send("getSettings");
  check("site switch is visible as soon as it returns", afterSwitch.disabledSites.includes("example.com"), JSON.stringify(afterSwitch.disabledSites));
  await send("setSiteEnabled", { site: "example.com", enabled: true });

  // A change made while the lists are rebuilding must still be applied (not dropped).
  await send("setList", { id: "easyAnnoyances", enabled: true });
  await send("saveMyFilters", { text: MY_FILTERS });
  for (let i = 0; i < 120 && (await send("getSettings")).loading; i++) await sleep(1000);
  const afterRebuild = await send("getSettings");
  check("change during a rebuild is applied", afterRebuild.lists.easyAnnoyances?.ok && afterRebuild.lists.user?.cosmetic === 3, JSON.stringify(afterRebuild.lists.user));
  await send("setList", { id: "easyAnnoyances", enabled: false });
  for (let i = 0; i < 120 && (await send("getSettings")).loading; i++) await sleep(1000);

  await go(pageUrl);
  await sleep(2500);
  const probes = JSON.parse((await evaluate("JSON.stringify(window.results)")).value);
  check("tracker blocked (Hotjar)", probes.tracker === "blocked", probes.tracker);
  check("tracker blocked (Facebook pixel)", probes.tracker2 === "blocked", probes.tracker2);
  check("first-party image allowed", probes.firstPartyImage === "loaded", probes.firstPartyImage);
  const hidden = (await evaluate("getComputedStyle(document.querySelector('.pb-hide-me')).display")).value;
  check("cosmetic rule from My filters hides the element", hidden === "none", hidden);
  const proc = (await evaluate("getComputedStyle(document.querySelector('.pb-proc')).display")).value;
  check("procedural rule (:has-text) hides the element", proc === "none", proc);
  const early = (await evaluate("String(window.scriptletEarly)")).value;
  check("scriptlet runs before the page's first script", early === "true", early);
  const htmlFiltered = (await evaluate("JSON.stringify({ gone: window.pbHtmlFiltered === undefined, rest: !!document.querySelector('.pb-hide-me') })")).value;
  check("HTML filter (##^) takes the script out of the page, the rest stays", htmlFiltered === '{"gone":true,"rest":true}', htmlFiltered);
  const generic = (await evaluate("getComputedStyle(document.querySelector('.pb-generic-ad')).display")).value;
  check("generic hiding rule (##.class) hides the element", generic === "none", generic);
  const ima = (await evaluate("JSON.stringify({ real: !!window.realIma, standIn: !!window.google?.ima?.AdsLoader })")).value;
  check("$redirect answers the script with PrivaBlock's IMA stand-in", ima === '{"real":false,"standIn":true}', ima);

  // Element picker: started for the active tab, a real click picks, Enter saves the rule.
  const { context: ctl } = await bidi("browsingContext.create", { type: "tab", background: true });
  await bidi("browsingContext.navigate", { context: ctl, url: `${BASE}/ui/settings.html`, wait: "complete" });
  const started = await send("startPicker", {}, ctl);
  await sleep(500);
  const box = JSON.parse((await evaluate(`JSON.stringify(document.querySelector(".pb-pick-me").getBoundingClientRect())`)).value);
  await bidi("input.performActions", { context, actions: [{ type: "pointer", id: "mouse", actions: [
    { type: "pointerMove", x: Math.round(box.x + 20), y: Math.round(box.y + 20) }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }] });
  await sleep(300);
  await bidi("input.performActions", { context, actions: [{ type: "key", id: "kb", actions: [{ type: "keyDown", value: "\uE007" }, { type: "keyUp", value: "\uE007" }] }] });
  for (let i = 0; i < 40 && (await send("getSettings", {}, ctl)).loading; i++) await sleep(500);
  await sleep(500);
  const mine = (await send("getSettings", {}, ctl)).myFilters;
  const pickedHidden = (await evaluate("getComputedStyle(document.querySelector('.pb-pick-me')).display")).value;
  check("element picker saves a rule and hides the element", started?.ok && /127\.0\.0\.1##.*pb-pick-me/.test(mine) && pickedHidden === "none", JSON.stringify({ started, mine, pickedHidden }));

  // Zapper: a click removes the element at once, Esc ends it, no rule is saved.
  const zapStarted = await send("startPicker", { mode: "zap" }, ctl);
  await sleep(500);
  const zbox = JSON.parse((await evaluate(`JSON.stringify(document.querySelector(".pb-zap-me").getBoundingClientRect())`)).value);
  await bidi("input.performActions", { context, actions: [{ type: "pointer", id: "mouse", actions: [
    { type: "pointerMove", x: Math.round(zbox.x + 20), y: Math.round(zbox.y + 20) }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }] }] });
  await sleep(300);
  await bidi("input.performActions", { context, actions: [{ type: "key", id: "kb", actions: [{ type: "keyDown", value: "\uE00C" }, { type: "keyUp", value: "\uE00C" }] }] });
  await sleep(300);
  const zapped = (await evaluate("JSON.stringify({ gone: !document.querySelector('.pb-zap-me'), ui: !!document.querySelector('privablock-picker') })")).value;
  const zapRule = /pb-zap-me/.test((await send("getSettings", {}, ctl)).myFilters);
  check("zapper removes the clicked element, saves no rule, Esc closes it", zapStarted?.ok && zapped === '{"gone":true,"ui":false}' && !zapRule, JSON.stringify({ zapStarted, zapped, zapRule }));

  // Cookie banners: a known consent tool's "Reject all" is pressed; Global Privacy Control is sent and set.
  const consent = (await evaluate("JSON.stringify({ rejected: window.pbRejected === true, gpc: navigator.globalPrivacyControl })")).value;
  check("cookie banner rejected, Global Privacy Control header and navigator flag", consent === '{"rejected":true,"gpc":true}' && gpcSeen === "1", JSON.stringify({ consent, gpcSeen }));

  // Strict blocking: a visit to a site blocked whole lands on the "blocked" page; "Open it anyway" goes on.
  const strictUrl = "https://strict-test.example/path?x=1";
  await go(strictUrl).catch(() => {});
  await sleep(800);
  const strictPage = (await evaluate("JSON.stringify({ page: location.pathname, url: document.getElementById('url')?.textContent })")).value;
  await evaluate("document.getElementById('proceed').click()");
  await sleep(1500);
  const after = (await bidi("browsingContext.getTree", { root: context })).contexts[0].url;
  check("strict blocking: the visit shows the blocked page, Open it anyway goes on", strictPage === JSON.stringify({ page: "/ui/blocked.html", url: strictUrl }) && after.startsWith("https://strict-test.example/"), JSON.stringify({ strictPage, after }));
  await go(pageUrl);

  // Fake-site warning: a lookalike of a known brand lands on the warning page before it loads.
  await go("https://paypa1.com/login").catch(() => {});
  await sleep(800);
  const fakePage = (await evaluate("JSON.stringify({ page: location.pathname + location.search, heading: document.getElementById('heading')?.textContent })")).value;
  // A password field on a page without https gets a note while it has focus.
  await go(`http://pb-http.example:${new URL(pageUrl).port}/login`);
  await evaluate("document.querySelector('input[type=password]').focus()");
  await sleep(400);
  const httpNote = (await evaluate("!!document.querySelector('privablock-note')")).value;
  check("http password note: shown on a plain-http site", httpNote === true, String(httpNote));
  check("fake-site warning: a paypal lookalike shows the warning", /^\{"page":"\/ui\/blocked\.html\?fake=paypal","heading":"[^"]+"/.test(fakePage || "") && !/blockedHeading/.test(fakePage), fakePage);
  await go(pageUrl);

  // CNAME uncloaking needs the dns API: an alias resolves to its canonical name.
  const canonical = (await evaluate(`browser.dns.resolve("www.github.com", ["canonical_name"]).then((r) => r.canonicalName || "").catch((e) => "error: " + e.message)`, ctl)).value;
  check("CNAME uncloaking: the dns API gives canonical names", canonical === "github.com", canonical);

  // Backup: restoring a file replaces the settings; the original comes back the same way.
  const before = await send("getSettings", {}, ctl);
  const imported = await send("importSettings", { data: { app: "PrivaBlock", backup: 1, profile: "light", myFilters: "example.org##.x", disabledSites: ["restored.example"] } }, ctl);
  const restored = await send("getSettings", {}, ctl);
  check("a backup file restores settings", imported?.ok && restored.profile === "light" && restored.myFilters === "example.org##.x" && restored.disabledSites.includes("restored.example"), JSON.stringify({ imported, profile: restored.profile }));
  await send("importSettings", { data: { app: "PrivaBlock", backup: 1, profile: before.profile, listOverrides: before.listOverrides, myFilters: MY_FILTERS, disabledSites: before.disabledSites } }, ctl);
  for (let i = 0; i < 120 && (await send("getSettings", {}, ctl)).loading; i++) await sleep(1000);
  await bidi("browsingContext.close", { context: ctl });

  // The popup in a background tab: the test tab stays active, so getStats and the popup describe it.
  const { context: popup } = await bidi("browsingContext.create", { type: "tab", background: true });
  await bidi("browsingContext.setViewport", { context: popup, viewport: { width: 290, height: 420 } });
  await bidi("browsingContext.navigate", { context: popup, url: `${BASE}/ui/popup.html`, wait: "complete" });
  const stats = await send("getStats", {}, popup);
  check("popup stats describe the test tab", stats.site === "127.0.0.1" && stats.pageBlocked >= 2, JSON.stringify(stats));
  const testTab = (await evaluate(`browser.tabs.query({}).then((tabs) => tabs.find((t) => t.url.startsWith(${JSON.stringify(pageUrl)})).id)`, popup)).value;
  const badge = async () => (await evaluate(`browser.browserAction.getBadgeText({ tabId: ${testTab} })`, popup)).value;

  await send("setShowBadge", { enabled: false }, popup);
  const badgeOff = (await send("getSettings", {}, popup)).showBadge;
  const textOff = await badge();
  check("badge setting off round-trips and clears the badge", badgeOff === false && textOff === "", JSON.stringify({ badgeOff, textOff }));
  await send("setShowBadge", { enabled: true }, popup);
  const badgeOn = (await send("getSettings", {}, popup)).showBadge;
  const textOn = await badge();
  check("badge setting on round-trips and shows the count", badgeOn === true && textOn !== "", JSON.stringify({ badgeOn, textOn }));

  const popupView = async () => {
    await sleep(2000); // the popup refreshes once a second
    return JSON.parse((await evaluate(`JSON.stringify({ state: document.body.dataset.state, site: document.getElementById("site").textContent })`, popup)).value);
  };
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: false }, popup);
  const viewOff = await popupView();
  const textSiteOff = await badge();
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: true }, popup);
  const viewOn = await popupView();
  const textSiteOn = await badge();
  const drawn = JSON.parse((await evaluate(`JSON.stringify({ quills: document.querySelectorAll("#quills polygon").length, count: document.getElementById("count").textContent })`, popup)).value);
  const named = (await evaluate(`document.getElementById("companies").click(), JSON.stringify({ line: document.getElementById("companies").hidden ? "" : document.getElementById("companiesText").textContent, rows: document.querySelectorAll("#companyList p").length })`, popup)).value;
  check("report: the popup names the companies and lists them", /Hotjar/.test(JSON.parse(named).line) && JSON.parse(named).rows >= 1, named);
  if (shotsDir) {
    await mkdir(shotsDir, { recursive: true });
    const { data } = await bidi("browsingContext.captureScreenshot", { context: popup, origin: "document" });
    await writeFile(`${shotsDir}/firefox-popup-site-${dark ? "dark" : "light"}.png`, Buffer.from(data, "base64"));
  }
  check("site disabled: the popup shows the test site as off", viewOff.state === "off" && viewOff.site === "127.0.0.1" && viewOn.state === "on", JSON.stringify({ viewOff, viewOn }));
  check("site switched off without a reload: the badge is empty, and comes back", textSiteOff === "" && textSiteOn !== "", JSON.stringify({ textSiteOff, textSiteOn }));
  check("the popup draws one quill per blocked request in the current row", Number(drawn.count) > 0 && drawn.quills === quillCount(Number(drawn.count)), JSON.stringify(drawn));

  const pageStats = await send("getStats", {}, popup);
  check("report: the page's blocked trackers are named by company", pageStats.companies?.some((c) => c.name === "Hotjar"), JSON.stringify(pageStats.companies));
  const week = await send("getReport", {}, popup);
  check("report: the week names the site and the company", week?.enabled && week.companies.some((c) => c.name === "Hotjar") && week.sites.some((s) => s.site === "127.0.0.1"), JSON.stringify(week));
  check("report: a tracker inside a frame counts for the page's site", week?.sites.length === 1 && week.sites[0].companies >= 2 && week.companies.some((c) => c.name === "Google"), JSON.stringify(week?.sites));
  await send("setReportEnabled", { enabled: false }, popup);
  const reportOff = await send("getReport", {}, popup);
  check("report: switching it off empties it", reportOff && !reportOff.enabled && reportOff.blocked === 0, JSON.stringify(reportOff));
  await send("setReportEnabled", { enabled: true }, popup);
  await go(`${pageUrl}empty`);
  await sleep(1000);
  const empty = await send("getStats", {}, popup);
  check("a page with nothing blocked counts zero", empty.pageBlocked === 0, JSON.stringify(empty));
  await go(`${pageUrl}empty?pbtrack=1&keep=2`);
  const search = (await evaluate("location.search")).value;
  check("$removeparam: the page loads without the tracking parameter", search === "?keep=2", search);
  await go("https://www.google.com/amp/s/amp-test.example/news/1?x=1").catch(() => {});
  await sleep(800);
  const ampTo = (await bidi("browsingContext.getTree", { root: context })).contexts[0].url;
  await go(`${pageUrl}amp`);
  await sleep(1000);
  const canon = (await evaluate("location.pathname + location.search")).value;
  check("AMP: Google's copy and an AMP page lead to the normal page", ampTo === "https://amp-test.example/news/1?x=1" && canon === "/empty?canon=1", JSON.stringify({ ampTo, canon }));
  await go(`${pageUrl}goto?to=${encodeURIComponent(btoa(`${pageUrl}empty?landed=1`))}`);
  const landed = (await evaluate("location.pathname + location.search")).value;
  check("$urlskip: a redirect link goes straight to its destination", landed === "/empty?landed=1", landed);
  await bidi("browsingContext.close", { context: popup });

  // Per-site switch: turned off → the same page loads the trackers.
  await go(`${BASE}/ui/settings.html`);
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: false });
  await go(pageUrl);
  await sleep(2500);
  const off = JSON.parse((await evaluate("JSON.stringify(window.results)")).value);
  check("site switch off: trackers load again", off.tracker === "loaded", off.tracker);
  await go(`${BASE}/ui/settings.html`);
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: true });

  if (shotsDir) {
    await mkdir(shotsDir, { recursive: true });
    const theme = dark ? "dark" : "light";
    for (const [name, url, w, h] of [["settings", `${BASE}/ui/settings.html`, 900, 1400], ["popup", `${BASE}/ui/popup.html`, 290, 420], ["report", `${BASE}/ui/settings.html#report`, 900, 760]]) {
      await go(pageUrl); // the viewport can't be set while an extension page is shown
      await bidi("browsingContext.setViewport", { context, viewport: { width: w, height: h } });
      await go(url);
      await sleep(800);
      const { data } = await bidi("browsingContext.captureScreenshot", { context, origin: "document" });
      await writeFile(`${shotsDir}/firefox-${name}-${theme}.png`, Buffer.from(data, "base64"));
    }
    console.log(`screenshots in ${shotsDir}`);
  }
} catch (error) {
  check("test run", false, error.message);
} finally {
  ws.close();
  ff.kill();
  server.close();
  await sleep(500);
  await rm(profile, { recursive: true, force: true });
}
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
