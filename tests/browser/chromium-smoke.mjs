// Chromium smoke test: a throwaway profile of a Chromium browser with the built MV3 extension loaded,
// driven over the DevTools protocol. Same checks as the Firefox test, plus a Turkish UI screenshot.
//   npm run build && node tests/browser/chromium-smoke.mjs [--browser helium-browser] [--dark] [--lang tr] [--shots DIR]
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { quillCount } from "../../src/core/quills.js";

const root = new URL("../..", import.meta.url).pathname;
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
// Chrome for Testing (~/.cache/chrome-for-testing): real Chrome that still takes --load-extension, no bundled blocker.
const browserBin = arg("--browser", `${process.env.HOME}/.cache/chrome-for-testing/chrome`);
const lang = arg("--lang", "en");
const dark = process.argv.includes("--dark");
const shotsDir = arg("--shots", null);
const PORT = 9334;
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MY_FILTERS = ["127.0.0.1##.pb-hide-me", "127.0.0.1##.pb-proc:has-text(Sponsored)", "127.0.0.1##+js(set, pbTest, true)", "##.pb-generic-ad", "/ima3.js$script,redirect=google-ima.js,domain=127.0.0.1", "||127.0.0.1^$removeparam=pbtrack", "||strict-test.example^", "||127.0.0.1^*/goto?$urlskip=?to -base64,doc"].join("\n");
const PAGE = `<!doctype html><title>t</title><div class="pb-hide-me">cosmetic target</div>
<div class="pb-proc">Sponsored content</div><div class="pb-generic-ad">generic</div><script src="/ima3.js"></script><div class="pb-pick-me" style="width:300px;height:60px;background:#eee">pick me</div><div class="pb-zap-me" style="width:300px;height:60px;background:#ddd">zap me</div><div id="onetrust-banner-sdk"><button id="onetrust-reject-all-handler" onclick="window.pbRejected = true">Reject all</button></div><script>
window.results = {};
function probe(name, tag, url) { const el = document.createElement(tag); el.onload = () => (results[name] = "loaded"); el.onerror = () => (results[name] = "blocked"); el.src = url; document.body.appendChild(el); }
probe("tracker", "script", "https://static.hotjar.com/c/hotjar-1.js");
probe("tracker2", "script", "https://connect.facebook.net/en_US/fbevents.js");
probe("firstPartyImage", "img", "/pixel.png");
</script>`;
// 30 blocked requests on one page: more than a quill row (23), and more getStats calls than Chromium's
// getMatchedRules quota (20 per 10 minutes) are made against it below.
const MANY = `<!doctype html><title>many</title><script>
window.done = 0;
const one = (i) => new Promise((ok) => { const s = document.createElement("script"); s.onload = s.onerror = () => ok(done++); s.src = "https://static.hotjar.com/c/hotjar-1.js?n=" + i; document.head.appendChild(s); });
window.more = (k) => Promise.all(Array.from({ length: k }, () => one(done + Math.random())));
more(30);
</script>`;
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let gpcSeen = null; // the Sec-GPC header of the last page request
const server = createServer((req, res) => {
  if (req.url === "/") gpcSeen = req.headers["sec-gpc"] ?? "";
  if (req.url === "/ima3.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.realIma = true;");
  if (req.url === "/pixel.png") return res.writeHead(200, { "content-type": "image/png" }).end(PIXEL);
  if (req.url === "/login") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><meta charset="utf-8"><title>Giriş</title><body style="font:16px system-ui;padding:40px"><h2>Giriş yap</h2><p><input placeholder="E-posta" style="width:280px;padding:8px"></p><p><input type="password" placeholder="Parola" style="width:280px;padding:8px"></p>');
  if (req.url === "/dl") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><meta charset="utf-8"><title>dl</title><body style="font:16px system-ui;padding:40px"><a id="dl" href="/setup.exe">Uygulamayı indir</a>');
  if (req.url === "/amp") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><html amp><link rel="canonical" href="/empty?canon=1"><title>amp</title>amp copy</html>');
  res.writeHead(200, { "content-type": "text/html" }).end(req.url === "/many" ? MANY : PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${server.address().port}/`;

const profile = await mkdtemp(`${tmpdir()}/pb-cr-`);
const browser = spawn(browserBin, [
  "--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--no-first-run",
  "--no-default-browser-check", `--load-extension=${root}dist/chromium`, `--lang=${lang}`,
  "--host-resolver-rules=MAP pb-http.example 127.0.0.1, MAP paypa1.com 127.0.0.1",
  ...(dark ? ["--force-dark-mode", "--blink-settings=preferredColorScheme=0"] : []), "about:blank",
], { stdio: "ignore", env: { ...process.env, LANGUAGE: lang } });

async function json(path, method = "GET") {
  for (let i = 0; i < 60; i++) {
    try {
      return await (await fetch(`http://127.0.0.1:${PORT}${path}`, { method })).json();
    } catch {
      await sleep(500);
    }
  }
  throw new Error("DevTools endpoint not reachable");
}

/** Minimal CDP client for one target. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let id = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method) listeners.get(msg.method)?.(msg.params);
    if (msg.id && pending.has(msg.id)) {
      const { ok, bad } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? bad(new Error(msg.error.message)) : ok(msg.result);
    }
  };
  const call = (method, params = {}) => new Promise((ok, bad) => {
    const n = id++;
    pending.set(n, { ok, bad });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { call, on: (method, fn) => listeners.set(method, fn), close: () => ws.close() };
}

try {
  let extId = "";
  for (let i = 0; i < 40 && !extId; i++) {
    const targets = await json("/json/list");
    const sw = targets.find((t) => t.type === "service_worker" && t.url.endsWith("/chromium/background.js"));
    extId = sw ? new URL(sw.url).host : "";
    if (!extId) await sleep(500);
  }
  check("extension service worker started", !!extId);
  const BASE = `chrome-extension://${extId}`;
  const target = await json(`/json/new?about:blank`, "PUT");
  const page = await connect(target.webSocketDebuggerUrl);
  await page.call("Page.enable");
  const go = async (url) => {
    // shortcut: the first navigation from an extension page to the test page can come back net::ERR_ABORTED
    // (cause not found); one retry loads it. Drop the retry once that abort is understood.
    const first = (await page.call("Page.navigate", { url })).errorText;
    if (first) {
      console.log(`retry  navigation to ${url} returned ${first}; trying once more`);
      await sleep(1000);
      const second = (await page.call("Page.navigate", { url })).errorText;
      if (second) throw new Error(`navigation to ${url} failed twice: ${second}`);
    }
    await sleep(1500);
  };
  const evaluate = async (expression) => (await page.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  const send = (type, data = {}) => evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ type, ...data })})`);

  await go(`${BASE}/ui/settings.html`);
  let settings;
  for (let i = 0; i < 30; i++) {
    settings = await send("getSettings");
    if (settings?.ruleCount > 1000) break;
    await sleep(1000);
  }
  check("bundled rulesets enabled", settings?.ruleCount > 1000, settings?.ruleCount);
  check("no static ruleset error", !settings?.staticError, settings?.staticError);
  check("balanced profile is the default", settings?.profile === "balanced");
  await send("saveMyFilters", { text: MY_FILTERS });
  const registered = await evaluate("chrome.scripting.getRegisteredContentScripts().then((s) => s.filter((c) => c.id.startsWith('sl-')).length)");
  check("bundled lists' scriptlets are registered", registered > 0, registered);

  await go(pageUrl);
  let probes;
  for (let i = 0; i < 50 && Object.keys((probes = await evaluate("window.results")) || {}).length < 3; i++) await sleep(200);
  if (Object.keys(probes || {}).length < 3) throw new Error(`test page probes not finished after 10 s: ${JSON.stringify(probes)}`);
  check("tracker blocked (Hotjar)", probes.tracker === "blocked", probes.tracker);
  check("tracker blocked (Facebook pixel)", probes.tracker2 === "blocked", probes.tracker2);
  check("first-party image allowed", probes.firstPartyImage === "loaded", probes.firstPartyImage);
  check("cosmetic rule from My filters hides the element", (await evaluate("getComputedStyle(document.querySelector('.pb-hide-me')).display")) === "none");
  check("procedural rule (:has-text) hides the element", (await evaluate("getComputedStyle(document.querySelector('.pb-proc')).display")) === "none");
  // My filters reach the page by message on Chromium: after its first scripts, so read the value later.
  check("scriptlet from My filters runs in the page", (await evaluate("String(window.pbTest)")) === "true");
  check("generic hiding rule (##.class) hides the element", (await evaluate("getComputedStyle(document.querySelector('.pb-generic-ad')).display")) === "none");
  const ima = await evaluate("JSON.stringify({ real: !!window.realIma, standIn: !!window.google?.ima?.AdsLoader })");
  check("$redirect answers the script with PrivaBlock's IMA stand-in", ima === '{"real":false,"standIn":true}', ima);

  // Element picker: started for the active tab from an extension page, a real click picks, Enter saves.
  {
    const ctlTarget = await json(`/json/new?${BASE}/ui/settings.html`, "PUT");
    const ctl = await connect(ctlTarget.webSocketDebuggerUrl);
    await page.call("Page.bringToFront");
    await sleep(1000);
    const ask = (type, data = {}) => ctl.call("Runtime.evaluate", { expression: `chrome.runtime.sendMessage(${JSON.stringify({ type, ...data })})`, awaitPromise: true, returnByValue: true }).then((r) => r.result.value);
    const started = await ask("startPicker");
    await sleep(500);
    const box = await evaluate(`JSON.parse(JSON.stringify(document.querySelector(".pb-pick-me").getBoundingClientRect()))`);
    const at = { x: Math.round(box.x + 20), y: Math.round(box.y + 20) };
    await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await page.call("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: 1 });
    await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
    await sleep(300);
    await page.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await page.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await sleep(1500);
    const mine = (await ask("getSettings")).myFilters;
    const pickedHidden = await evaluate("getComputedStyle(document.querySelector('.pb-pick-me')).display");
    check("element picker saves a rule and hides the element", started?.ok && /127\.0\.0\.1##.*pb-pick-me/.test(mine) && pickedHidden === "none", JSON.stringify({ started, mine, pickedHidden }));

    // Zapper: a click removes the element at once, Esc ends it, no rule is saved.
    let pickerOpenMs = 0; // the picker closes once its rule is saved
    for (; pickerOpenMs < 15000 && (await evaluate("!!document.querySelector('privablock-picker')")); pickerOpenMs += 250) await sleep(250);
    console.log(`      (picker closed ${pickerOpenMs} ms after the check)`);
    const zapStarted = await ask("startPicker", { mode: "zap" });
    await sleep(500);
    const zbox = await evaluate(`JSON.parse(JSON.stringify(document.querySelector(".pb-zap-me").getBoundingClientRect()))`);
    const zat = { x: Math.round(zbox.x + 20), y: Math.round(zbox.y + 20) };
    await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...zat });
    await page.call("Input.dispatchMouseEvent", { type: "mousePressed", ...zat, button: "left", clickCount: 1 });
    await page.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...zat, button: "left", clickCount: 1 });
    await sleep(300);
    await page.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(300);
    const zapped = await evaluate("JSON.stringify({ gone: !document.querySelector('.pb-zap-me'), ui: !!document.querySelector('privablock-picker') })");
    const zapRule = /pb-zap-me/.test((await ask("getSettings")).myFilters);
    check("zapper removes the clicked element, saves no rule, Esc closes it", zapStarted?.ok && zapped === '{"gone":true,"ui":false}' && !zapRule, JSON.stringify({ zapStarted, zapped, zapRule }));

    // Cookie banners: a known consent tool's "Reject all" is pressed; Global Privacy Control is sent and set.
    const consent = await evaluate("JSON.stringify({ rejected: window.pbRejected === true, gpc: navigator.globalPrivacyControl })");
    check("cookie banner rejected, Global Privacy Control header and navigator flag", consent === '{"rejected":true,"gpc":true}' && gpcSeen === "1", JSON.stringify({ consent, gpcSeen }));

    // Fingerprint protection (opt-in): a canvas read back on the page no longer matches what was drawn.
    const drawn = `(() => { const c = document.createElement("canvas"); c.width = 64; c.height = 64; const x = c.getContext("2d");
      x.fillStyle = "#336699"; x.fillRect(0, 0, 64, 64); const d = x.getImageData(0, 0, 64, 64).data; let off = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] !== 0x33 || d[i + 1] !== 0x66 || d[i + 2] !== 0x99) off++; return off; })()`;
    const fpBefore = await evaluate(drawn);
    await ask("setFingerprint", { enabled: true });
    await page.call("Page.navigate", { url: `${pageUrl}empty?fp=1` });
    await sleep(1500);
    const fpAfter = await evaluate(drawn);
    await ask("setFingerprint", { enabled: false });
    check("fingerprint protection: canvas read-backs change only when it is on", fpBefore === 0 && fpAfter > 0 && fpAfter < 200, JSON.stringify({ fpBefore, fpAfter }));

    // AMP: Google's AMP copy goes to the publisher's address; an AMP page goes to its canonical version.
    await page.call("Page.navigate", { url: "https://www.google.com/amp/s/amp-test.example/news/1?x=1" });
    await sleep(1500);
    const { currentIndex, entries } = await page.call("Page.getNavigationHistory");
    const ampTo = entries[currentIndex]?.url || "";
    await page.call("Page.navigate", { url: `${pageUrl}amp` });
    await sleep(2000);
    const canon = await evaluate("location.pathname + location.search").catch(() => "");
    check("AMP: Google's copy and an AMP page lead to the normal page", ampTo === "https://amp-test.example/news/1?x=1" && canon === "/empty?canon=1", JSON.stringify({ ampTo, canon }));

    // $urlskip: the tab is sent from a redirect link straight to the address inside it.
    await page.call("Page.navigate", { url: `${pageUrl}goto?to=${encodeURIComponent(btoa(`${pageUrl}empty?landed=1`))}` });
    await sleep(2000);
    const landed = await evaluate("location.pathname + location.search");
    check("$urlskip: a redirect link goes straight to its destination", landed === "/empty?landed=1", landed);

    // Strict blocking: a visit to a site blocked whole lands on the "blocked" page; "Open it anyway" goes on.
    const strictUrl = "https://strict-test.example/path?x=1";
    await page.call("Page.navigate", { url: strictUrl });
    await sleep(1500);
    const strictPage = await evaluate("JSON.stringify({ page: location.pathname, url: document.getElementById('url')?.textContent })");
    await evaluate("document.getElementById('proceed').click()");
    await sleep(2000);
    const after = await evaluate("location.href").catch(() => "");
    const afterUrl = after || (await page.call("Runtime.evaluate", { expression: "location.href", returnByValue: true })).result?.value;
    check("strict blocking: the visit shows the blocked page, Open it anyway goes on", strictPage === JSON.stringify({ page: "/ui/blocked.html", url: strictUrl }) && /strict-test\.example|chrome-error/.test(afterUrl || ""), JSON.stringify({ strictPage, afterUrl }));
    await go(pageUrl);

    // Fake-site warning: a lookalike of a known brand is sent to the warning page as the visit starts.
    await page.call("Page.navigate", { url: "https://paypa1.com/login" });
    await sleep(2000);
    const fakePage = await evaluate("location.pathname + location.search").catch(() => "");
    check("fake-site warning: a paypal lookalike shows the warning", fakePage === "/ui/blocked.html?fake=paypal", fakePage);
    const port = new URL(pageUrl).port;
    const snap = async (name) => {
      if (!shotsDir) return;
      await mkdir(shotsDir, { recursive: true });
      const { data } = await page.call("Page.captureScreenshot", { format: "png" });
      await writeFile(`${shotsDir}/${name}-${lang}.png`, Buffer.from(data, "base64"));
    };
    if (shotsDir) await snap("fake-warning");

    // A password field on a page without https gets a note while it has focus (not on local addresses).
    await go(`http://pb-http.example:${port}/login`);
    await evaluate("document.querySelector('input[type=password]').focus()");
    await sleep(400);
    const httpNote = await evaluate("!!document.querySelector('privablock-note')");
    await snap("http-password");
    await go(`${pageUrl}login`);
    await evaluate("document.querySelector('input[type=password]').focus()");
    await sleep(400);
    const localNote = await evaluate("!!document.querySelector('privablock-note')");
    check("http password note: shown on a plain-http site, not on a local address", httpNote === true && localNote === false, JSON.stringify({ httpNote, localNote }));

    // A program download from a suspected fake site (opened anyway) asks first.
    await ask("strictBypass", { url: `http://paypa1.com:${port}/dl` });
    await go(`http://paypa1.com:${port}/dl`);
    let dialog = "";
    page.on("Page.javascriptDialogOpening", (p) => {
      dialog = p.message;
      page.call("Page.handleJavaScriptDialog", { accept: false });
    });
    await evaluate("setTimeout(() => document.getElementById('dl').click(), 0)");
    await sleep(1500);
    const stayed = await evaluate("location.pathname");
    check("fake-site download: asks first, Cancel keeps the file from loading", /paypa1\.com/.test(dialog) && stayed === "/dl", JSON.stringify({ dialog: dialog.slice(0, 60), stayed }));
    await go(pageUrl);

    const before = await ask("getSettings");
    const imported = await ask("importSettings", { data: { app: "PrivaBlock", backup: 1, profile: "light", myFilters: "example.org##.x", disabledSites: ["restored.example"] } });
    const restored = await ask("getSettings");
    check("a backup file restores settings", imported?.ok && restored.profile === "light" && restored.myFilters === "example.org##.x" && restored.disabledSites.includes("restored.example"), JSON.stringify({ imported, profile: restored?.profile }));
    await ask("importSettings", { data: { app: "PrivaBlock", backup: 1, profile: before.profile, listOverrides: before.listOverrides, myFilters: MY_FILTERS, disabledSites: before.disabledSites } });
    ctl.close();
    await json(`/json/close/${ctlTarget.id}`).catch(() => {});
    await page.call("Page.bringToFront");
  }

  // The popup's "blocked on this page" count, asked from an extension page about the test tab.
  const statsTarget = await json(`/json/new?${BASE}/ui/settings.html`, "PUT");
  const statsPage = await connect(statsTarget.webSocketDebuggerUrl);
  await sleep(1500);
  const evalIn = async (cdp, expression) => (await cdp.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  const sendIn = (cdp, type, data = {}) => evalIn(cdp, `chrome.runtime.sendMessage(${JSON.stringify({ type, ...data })})`);
  const stats = await evalIn(statsPage, `(async () => { const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(`${pageUrl}*`)} }); return chrome.runtime.sendMessage({ type: "getStats", tabId: tab.id }); })()`);
  check("popup counts blocked requests on the page", stats?.pageBlocked >= 2, JSON.stringify(stats));
  check("report: the page's blocked trackers are named by company", stats?.companies?.some((c) => c.name === "Hotjar"), JSON.stringify(stats?.companies));
  await sleep(1000); // the week is written half a second after the last block
  const week = await sendIn(statsPage, "getReport");
  check("report: the week names the site and the company", week?.enabled && week.companies.some((c) => c.name === "Hotjar") && week.sites.some((s) => s.site === "127.0.0.1"), JSON.stringify(week));
  await sendIn(statsPage, "setReportEnabled", { enabled: false });
  const reportOff = await sendIn(statsPage, "getReport");
  check("report: switching it off empties it", reportOff && !reportOff.enabled && reportOff.blocked === 0, JSON.stringify(reportOff));
  await sendIn(statsPage, "setReportEnabled", { enabled: true });

  // The toolbar number is the popup's count. Chromium's automatic count (3.4.4–3.4.6) also took in every request the
  // GPC header rule touched, so it ran far above the blocks.
  const badgeNow = () => evalIn(statsPage, `(async () => { const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(`${pageUrl}*`)} }); return [await chrome.action.getBadgeText({ tabId: tab.id }), (await chrome.runtime.sendMessage({ type: "getStats", tabId: tab.id })).pageBlocked]; })()`);
  const [badgeAtStart, blockedNow] = await badgeNow();
  await sendIn(statsPage, "setShowBadge", { enabled: false });
  const badgeOff = (await sendIn(statsPage, "getSettings")).showBadge;
  const [textOff] = await badgeNow();
  await sendIn(statsPage, "setShowBadge", { enabled: true });
  const badgeOn = (await sendIn(statsPage, "getSettings")).showBadge;
  const [textOn] = await badgeNow();
  check("badge setting round-trips", badgeOff === false && badgeOn === true, JSON.stringify({ badgeOff, badgeOn }));
  check("the toolbar number is the popup's count and follows the setting", badgeAtStart === String(blockedNow) && textOff === "" && textOn === String(blockedNow), JSON.stringify({ badgeAtStart, blockedNow, textOff, textOn }));

  // The real popup page reads the active tab: open it in its own tab, then bring the test tab to the front.
  const popupTarget = await json(`/json/new?${BASE}/ui/popup.html`, "PUT");
  const popup = await connect(popupTarget.webSocketDebuggerUrl);
  await page.call("Page.bringToFront");
  const popupView = async () => {
    await sleep(2000); // the popup refreshes once a second
    return evalIn(popup, `({ state: document.body.dataset.state, site: document.getElementById("site").textContent })`);
  };
  await sendIn(statsPage, "setSiteEnabled", { site: "127.0.0.1", enabled: false });
  const viewOff = await popupView();
  await sendIn(statsPage, "setSiteEnabled", { site: "127.0.0.1", enabled: true });
  const viewOn = await popupView();
  const drawn = await evalIn(popup, `({ quills: document.querySelectorAll("#quills polygon").length, count: document.getElementById("count").textContent })`);
  if (shotsDir) {
    await mkdir(shotsDir, { recursive: true });
    await popup.call("Emulation.setDeviceMetricsOverride", { width: 290, height: 400, deviceScaleFactor: 1, mobile: false });
    if (dark) await popup.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await sleep(500);
    const { data } = await popup.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    await writeFile(`${shotsDir}/chromium-popup-site-${lang}-${dark ? "dark" : "light"}.png`, Buffer.from(data, "base64"));
  }
  check("site disabled: the popup shows the test site as off", viewOff?.state === "off" && viewOff.site === "127.0.0.1" && viewOn?.state === "on", JSON.stringify({ viewOff, viewOn }));
  check("the popup draws one quill per blocked request in the current row", Number(drawn?.count) > 0 && drawn.quills === quillCount(Number(drawn.count)), JSON.stringify(drawn));
  popup.close();
  await json(`/json/close/${popupTarget.id}`).catch(() => {});

  await go(`${pageUrl}empty?pbtrack=1&keep=2`);
  const search = await evaluate("location.search");
  check("$removeparam: the page loads without the tracking parameter", search === "?keep=2", search);

  // The open popup asks once a second; past 20 asks Chromium refuses getMatchedRules for 10 minutes,
  // and the count must not fall back to 0 then.
  await go(`${pageUrl}many`);
  for (let i = 0; i < 50 && (await evaluate("window.done")) < 30; i++) await sleep(200);
  const manyTab = await evalIn(statsPage, `chrome.tabs.query({ url: ${JSON.stringify(`${pageUrl}many`)} }).then(([t]) => t.id)`);
  const asked = [];
  for (let i = 0; i < 25; i++) asked.push((await sendIn(statsPage, "getStats", { tabId: manyTab }))?.pageBlocked);
  check("the page count keeps counting past a quill row and past 20 asks", asked.every((n) => n === 30), JSON.stringify(asked));

  // New blocks on an open page show on the next ask, without waiting for getMatchedRules.
  await evaluate("more(5)");
  await sleep(1000);
  const live = (await sendIn(statsPage, "getStats", { tabId: manyTab }))?.pageBlocked;
  check("the page count rises live as more requests are blocked", live === 35, live);

  // The count survives the service worker going to sleep (read from storage.session, so a woken worker
  // re-counting from getMatchedRules can't pass for it), and a block wakes the worker to count.
  const stored = () => evalIn(statsPage, `chrome.storage.session.get("tabCounts").then((r) => r.tabCounts?.[${manyTab}]?.n ?? null)`);
  const storedBefore = await stored();
  const workerUp = async () => (await json("/json/list")).some((t) => t.type === "service_worker" && t.url.startsWith(BASE));
  await page.call("ServiceWorker.enable");
  await page.call("ServiceWorker.stopAllWorkers");
  for (let i = 0; i < 20 && (await workerUp()); i++) await sleep(250);
  const stopped = !(await workerUp());
  await evaluate("more(5)");
  await sleep(1000);
  const woken = await workerUp();
  const storedAfter = await stored();
  const afterSleep = (await sendIn(statsPage, "getStats", { tabId: manyTab }))?.pageBlocked;
  check("a sleeping worker wakes on a block and keeps the count", storedBefore === 35 && stopped && woken && storedAfter === 40 && afterSleep === 40,
    JSON.stringify({ storedBefore, stopped, woken, storedAfter, afterSleep }));

  // A pushState navigation keeps the count (as Chromium's toolbar count does); a same-URL reload starts it again.
  await evaluate(`history.pushState({}, "", "/many?route")`);
  await sleep(1000);
  const afterPush = (await sendIn(statsPage, "getStats", { tabId: manyTab }))?.pageBlocked;
  check("a pushState navigation keeps the count", afterPush === 40, afterPush);
  await page.call("Page.navigate", { url: `${pageUrl}many` });
  await sleep(500);
  for (let i = 0; i < 50 && (await evaluate("window.done")) < 30; i++) await sleep(200);
  await page.call("Page.reload");
  await sleep(500);
  for (let i = 0; i < 50 && (await evaluate("window.done")) < 30; i++) await sleep(200);
  const afterReload = (await sendIn(statsPage, "getStats", { tabId: manyTab }))?.pageBlocked;
  check("a same-URL reload starts the count again", afterReload === 30, afterReload);
  statsPage.close();
  await json(`/json/close/${statsTarget.id}`).catch(() => {});

  await go(`${BASE}/ui/settings.html`);
  await evaluate(`(async () => { const box = document.getElementById("protectedSites"); box.value = "https://www.ornekbankam.com.tr/giris?x=1"; box.dispatchEvent(new Event("change")); await new Promise((r) => setTimeout(r, 500)); })()`);
  const protectedNow = (await send("getSettings")).protectedSites;
  check("protected sites: an address pasted from the address bar is saved as its host", JSON.stringify(protectedNow) === '["www.ornekbankam.com.tr"]', JSON.stringify(protectedNow));
  await send("setProtectedSites", { sites: [] });
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: false });
  await go(pageUrl);
  await sleep(2000);
  check("site switch off: trackers load again", (await evaluate("window.results.tracker")) === "loaded");
  await go(`${BASE}/ui/settings.html`);
  await send("setSiteEnabled", { site: "127.0.0.1", enabled: true });

  if (shotsDir) {
    await mkdir(shotsDir, { recursive: true });
    const tag = `${lang}-${dark ? "dark" : "light"}`;
    for (const [name, url, width, height] of [["settings", `${BASE}/ui/settings.html`, 900, 1400], ["popup", `${BASE}/ui/popup.html`, 290, 400]]) {
      await page.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      if (dark) await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
      await go(url);
      const { data } = await page.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      await writeFile(`${shotsDir}/chromium-${name}-${tag}.png`, Buffer.from(data, "base64"));
    }
    console.log(`screenshots in ${shotsDir}`);
  }
  page.close();
} catch (error) {
  check("test run", false, error.message);
} finally {
  browser.kill();
  server.close();
  await sleep(800);
  await rm(profile, { recursive: true, force: true });
}
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
