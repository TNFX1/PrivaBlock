// Real-world check: the same sites in headless Helium three ways (no blocker, PrivaBlock alone, Helium's own
// uBlock Origin alone) to see what PrivaBlock blocks, what leaks, and what breaks. Nothing opens on screen.
//   npm run build && node tests/browser/realworld.mjs [--out DIR] [--only name,name]
// Prints a table; writes results.json and one screenshot per site and mode to --out.
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

const root = new URL("../..", import.meta.url).pathname;
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const OUT = arg("--out", `${tmpdir()}/pb-realworld`);
const ONLY = arg("--only", "").split(",").filter(Boolean);
const UBO = "blockjmkbacgjkknlgpkjjiijinjdanf"; // Helium's built-in uBlock Origin
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SITES = [
  ["d3ward", "https://d3ward.github.io/toolz/adblock.html", 14000],
  ["adblock-tester", "https://adblock-tester.com/", 14000],
  ["youtube", "https://www.youtube.com/watch?v=jNQXAC9IVRw", 9000],
  ["youtube-ad", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", 9000], // monetized: gets ads without a blocker
  ["youtube-ad2", "https://www.youtube.com/watch?v=JGwWNGJdvx8", 9000], ["youtube-ad3", "https://www.youtube.com/watch?v=9bZkp7q19f0", 9000],
  ["youtube-ad4", "https://www.youtube.com/watch?v=kJQP7kiw5Fk", 9000],
  ["hurriyet", "https://www.hurriyet.com.tr/"], ["sozcu", "https://www.sozcu.com.tr/"],
  ["milliyet", "https://www.milliyet.com.tr/"], ["haberturk", "https://www.haberturk.com/"],
  ["ntv", "https://www.ntv.com.tr/"], ["ensonhaber", "https://www.ensonhaber.com/"],
  ["kanald-live", "https://www.kanald.com.tr/canli-yayin", 12000], ["atv-live", "https://www.atv.com.tr/canli-yayin", 12000],
  ["onedio", "https://onedio.com/"], ["webtekno", "https://www.webtekno.com/"],
  ["donanimhaber", "https://www.donanimhaber.com/"], ["eksisozluk", "https://eksisozluk.com/"],
  ["sabah", "https://www.sabah.com.tr/"], ["mynet", "https://www.mynet.com/"], ["haber7", "https://www.haber7.com/"],
  ["cumhuriyet", "https://www.cumhuriyet.com.tr/"], ["fanatik", "https://www.fanatik.com.tr/"], ["sporx", "https://www.sporx.com/"],
  ["takvim", "https://www.takvim.com.tr/"], ["posta", "https://www.posta.com.tr/"], ["yemek", "https://yemek.com/"],
  ["shiftdelete", "https://shiftdelete.net/"], ["chip-tr", "https://www.chip.com.tr/"], ["ajansspor", "https://ajansspor.com/"],
  ["cnn", "https://edition.cnn.com/"], ["theverge", "https://www.theverge.com/"],
  ["forbes", "https://www.forbes.com/"], ["fandom", "https://minecraft.fandom.com/wiki/Minecraft_Wiki"],
  ["dailymail", "https://www.dailymail.co.uk/home/index.html"],
].filter(([n]) => !ONLY.length || ONLY.includes(n));

// Hosts that are ads/trackers on any page; a request to one that is NOT blocked counts as a leak.
const AD_HOSTS = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|google-analytics\.com|googletagmanager\.com|googletagservices\.com|adservice\.google\.[a-z.]+|facebook\.net|connect\.facebook\.com|criteo\.(com|net)|taboola\.com|outbrain\.com|amazon-adsystem\.com|adnxs\.com|rubiconproject\.com|pubmatic\.com|scorecardresearch\.com|hotjar\.com|mc\.yandex\.ru|yandex\.ru\/metrika|teads\.tv|admatic\.com\.tr|smartadserver\.com|openx\.net|casalemedia\.com|quantserve\.com|chartbeat\.(com|net)|tiktok\.com\/i18n\/pixel|analytics\.tiktok\.com|clarity\.ms|bat\.bing\.com|ads\.yahoo\.com|moatads\.com|adsrvr\.org|3lift\.com|sharethrough\.com|onetrust\.com\/consent-receipt)$/;
const isAd = (url) => { try { const u = new URL(url); return AD_HOSTS.test(u.hostname) || AD_HOSTS.test(u.hostname + u.pathname); } catch { return false; } };

// Visible ad boxes left on the page (a hidden or collapsed slot doesn't count).
const VISIBLE_ADS = `(() => {
  const sel = 'iframe[src*="doubleclick"],iframe[src*="googlesyndication"],iframe[id^="google_ads_iframe"],ins.adsbygoogle,[id^="div-gpt-ad"],[id*="taboola"],[class*="taboola"],[class*="OUTBRAIN"],[id*="outbrain"],[class*="ad-slot"],[class*="adslot"],[id*="adslot"],[class*="reklam"],[id*="reklam"],[data-ad-slot],[data-google-query-id]';
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (r.width >= 60 && r.height >= 40 && s.display !== "none" && s.visibility !== "hidden" && +s.opacity > 0.1) n++;
  }
  return n;
})()`;
const PAGE_INFO = `(() => {
  const text = document.body ? document.body.innerText : "";
  const yt = window.ytInitialPlayerResponse;
  return {
    title: document.title.slice(0, 60), textLen: text.length,
    antiAdblock: /ad ?block(er)?|reklam engelleyici|reklam engelleme/i.test(text.slice(0, 20000)) && /(disable|turn off|kapat|devre dışı|whitelist|beyaz liste)/i.test(text.slice(0, 20000)),
    ytAds: yt ? (yt.adPlacements || []).length + (yt.playerAds || []).length : null,
    score: (document.querySelector("#adb_test_r, .final_score, #score, .score")?.innerText || "").slice(0, 40),
    video: (() => { const v = document.querySelector("video"); return v ? Math.round(v.currentTime) : null; })(),
  };
})()`;

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let id = 0;
  const pending = new Map(), handlers = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { ok, bad } = pending.get(msg.id); pending.delete(msg.id); msg.error ? bad(new Error(msg.error.message)) : ok(msg.result); }
    else if (msg.method) for (const h of handlers) h(msg);
  };
  const call = (method, params = {}) => new Promise((ok, bad) => { const n = ++id; pending.set(n, { ok, bad }); ws.send(JSON.stringify({ id: n, method, params })); });
  return { call, on: (h) => handlers.push(h), close: () => ws.close() };
}

async function launch(mode, port) {
  const profile = await mkdtemp(`${tmpdir()}/pb-rw-`);
  const browser = spawn("helium-browser", [
    "--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run",
    "--no-default-browser-check", "--window-size=1366,900", "--lang=tr",
    ...(mode === "privablock" ? [`--load-extension=${root}dist/chromium`] : []), "about:blank",
  ], { stdio: "ignore", detached: true }); // own process group: helium-browser is a wrapper script
  const json = async (path, method = "GET") => {
    for (let i = 0; i < 60; i++) { try { return await (await fetch(`http://127.0.0.1:${port}${path}`, { method })).json(); } catch { await sleep(500); } }
    throw new Error("DevTools not reachable");
  };
  json.closeTab = (id) => fetch(`http://127.0.0.1:${port}/json/close/${id}`).catch(() => {}); // replies with text, not JSON
  const stop = async () => { try { process.kill(-browser.pid); } catch {} await sleep(800); await rm(profile, { recursive: true, force: true }); };
  try {
    await json("/json/version");
  } catch (error) {
    await stop(); // never leave a headless browser behind
    throw error;
  }
  if (mode !== "ublock") { // turn the built-in uBlock off through chrome://extensions (this throwaway profile only)
    const t = await json("/json/new?chrome://extensions", "PUT");
    const c = await cdp(t.webSocketDebuggerUrl);
    await sleep(1500);
    await c.call("Runtime.evaluate", { expression: `new Promise((r) => chrome.management.setEnabled("${UBO}", false, r))`, awaitPromise: true });
    c.close();
    await json.closeTab(t.id);
  }
  if (mode === "privablock") { // wait until the bundled rulesets are on
    let sw;
    for (let i = 0; i < 40 && !sw; i++) { sw = (await json("/json/list")).find((t) => t.type === "service_worker" && t.url.includes("/chromium/background.js")); if (!sw) await sleep(500); }
    if (!sw) throw new Error("PrivaBlock did not start");
    await sleep(6000);
  } else if (mode === "ublock") await sleep(8000); // let uBlock load its lists
  return { json, stop };
}

// Seconds until a muted <video> shows its first frames (YouTube's "slow start" for blockers shows here).
const VIDEO_START = `(async () => {
  const t0 = performance.now();
  while (performance.now() - t0 < 30000) {
    const v = document.querySelector("video");
    if (v) { v.muted = true; if (v.paused) v.play().catch(() => {}); if (v.currentTime > 0.5) return Math.round((performance.now() - t0) / 100) / 10; }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
})()`;

async function visit(json, url, wait = 9000, measureVideo = false) {
  const t = await json("/json/new?about:blank", "PUT");
  const page = await cdp(t.webSocketDebuggerUrl);
  const req = new Map(); // requestId -> url
  let blocked = 0, total = 0, errors = 0;
  const errorTexts = [];
  const leaks = new Set(), blockedAd = new Set();
  page.on((m) => {
    if (m.method === "Network.requestWillBeSent") { total++; req.set(m.params.requestId, m.params.request.url); }
    if (m.method === "Network.loadingFailed" && /BLOCKED_BY_CLIENT/.test(m.params.errorText || "")) { blocked++; const u = req.get(m.params.requestId); if (u && isAd(u)) blockedAd.add(new URL(u).hostname); req.delete(m.params.requestId); }
    if (m.method === "Network.loadingFinished") { const u = req.get(m.params.requestId); if (u && isAd(u)) leaks.add(new URL(u).hostname); }
    if (m.method === "Runtime.exceptionThrown") {
      errors++;
      const d = m.params.exceptionDetails;
      if (errorTexts.length < 6) errorTexts.push(`${(d.exception?.description || d.text || "").split("\n")[0].slice(0, 120)} @ ${(d.url || "").slice(0, 80)}:${d.lineNumber}`);
    }
  });
  await page.call("Network.enable"); await page.call("Runtime.enable"); await page.call("Page.enable");
  const nav = await page.call("Page.navigate", { url }).catch((e) => ({ errorText: e.message }));
  // measured from navigation, while the page is still loading
  const videoStart = measureVideo
    ? (await page.call("Runtime.evaluate", { expression: `new Promise((r) => setTimeout(r, 1500)).then(() => ${VIDEO_START})`, awaitPromise: true, returnByValue: true }).catch(() => ({ result: {} }))).result.value
    : undefined;
  await sleep(wait);
  await page.call("Runtime.evaluate", { expression: "window.scrollTo(0, 1600)" }).catch(() => {});
  await sleep(2500);
  const ev = async (e) => (await page.call("Runtime.evaluate", { expression: e, returnByValue: true }).catch(() => ({ result: {} }))).result.value;
  const info = (await ev(PAGE_INFO)) || {};
  const ads = await ev(VISIBLE_ADS);
  await page.call("Runtime.evaluate", { expression: "window.scrollTo(0, 0)" }).catch(() => {});
  await sleep(600);
  const shot = await page.call("Page.captureScreenshot", { format: "jpeg", quality: 55 }).catch(() => null);
  page.close(); await json.closeTab(t.id);
  return { navError: nav.errorText || "", videoStart, errorTexts, total, blocked, leaks: [...leaks], blockedAd: [...blockedAd], visibleAds: ads ?? null, jsErrors: errors, ...info, shot: shot?.data };
}

await mkdir(OUT, { recursive: true });
const results = {};
for (const [i, mode] of ["none", "privablock", "ublock"].entries()) {
  const { json, stop } = await launch(mode, 9700 + i * 7 + (process.pid % 7));
  try {
    for (const [name, url, wait] of SITES) {
    const r = await visit(json, url, wait, /youtube|live/.test(name)).catch((e) => ({ navError: e.message }));
    if (r.shot) { await writeFile(`${OUT}/${name}-${mode}.jpg`, Buffer.from(r.shot, "base64")); delete r.shot; }
    (results[name] ??= {})[mode] = r;
      console.error(`${mode.padEnd(10)} ${name.padEnd(14)} req ${String(r.total ?? "-").padStart(4)} blocked ${String(r.blocked ?? "-").padStart(3)} leaks ${(r.leaks || []).length} ads ${r.visibleAds ?? "-"} ${r.navError || ""}`);
    }
  } finally {
    await stop();
  }
}
await writeFile(`${OUT}/results.json`, JSON.stringify(results, null, 1));
console.log(`\nsite           | none: req/ads | PrivaBlock: blocked/leaks/ads/err | uBlock: blocked/leaks/ads`);
for (const [name, r] of Object.entries(results)) {
  const n = r.none || {}, p = r.privablock || {}, u = r.ublock || {};
  console.log(`${name.padEnd(14)} | ${String(n.total ?? "-").padStart(4)}/${n.visibleAds ?? "-"} | ${p.blocked ?? "-"}/${(p.leaks || []).length}/${p.visibleAds ?? "-"}/${p.jsErrors ?? "-"}${p.antiAdblock ? " ANTI-ADBLOCK" : ""}${p.ytAds ? ` YT-ADS ${p.ytAds}` : ""}${p.score ? ` score ${p.score}` : ""} | ${u.blocked ?? "-"}/${(u.leaks || []).length}/${u.visibleAds ?? "-"}${u.score ? ` score ${u.score}` : ""}`);
}
console.log(`\nfull results and screenshots: ${OUT}`);
