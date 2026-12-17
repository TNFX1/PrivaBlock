// YouTube home in headless Firefox over WebDriver BiDi: search, open two videos, then home; prints ad cells and cells per row (a row of 2 = a hole).
//   MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 node tests/browser/youtube-home-firefox.mjs <dist/firefox|none> <shot.png>
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const [ext, shot] = process.argv.slice(2);
const PORT = 9336;
const profile = await mkdtemp(`${tmpdir()}/ff-yt-`);
await writeFile(`${profile}/user.js`, `user_pref("intl.accept_languages", "tr-TR, tr");\nuser_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("datareporting.policy.dataSubmissionEnabled", false);\nuser_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.blocking_policy", 0);\n`);
const ff = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${PORT}`], { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60 && !ws; i++) { try { const s = new WebSocket(`ws://127.0.0.1:${PORT}/session`); await new Promise((ok, bad) => { s.onopen = ok; s.onerror = bad; }); ws = s; } catch { await sleep(500); } }
let nextId = 1; const pending = new Map();
ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
const bidi = (method, params = {}) => { const id = nextId++; ws.send(JSON.stringify({ id, method, params })); return new Promise((ok, bad) => pending.set(id, (msg) => (msg.type === "error" ? bad(new Error(`${method}: ${msg.message}`)) : ok(msg.result)))); };
try {
  await bidi("session.new", { capabilities: { alwaysMatch: { webSocketUrl: true } } });
  if (ext !== "none") await bidi("webExtension.install", { extensionData: { type: "path", path: ext } });
  const { context } = await bidi("browsingContext.create", { type: "tab" });
  await bidi("browsingContext.setViewport", { context, viewport: { width: 1400, height: 1000 } });
  const go = (url) => bidi("browsingContext.navigate", { context, url, wait: "complete" });
  const js = async (expr) => (await bidi("script.evaluate", { expression: expr, target: { context }, awaitPromise: true })).result?.value;
  await go("https://www.youtube.com/results?search_query=minecraft"); await sleep(6000);
  const vids = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll("ytd-video-renderer a#thumbnail[href^='/watch']")].slice(0, 2).map((a) => a.href))`) || "[]");
  for (const v of vids) { await go(v); await sleep(15000); console.error("playing", await js("(() => { const v = document.querySelector(\"video\"); return v ? v.currentTime.toFixed(1) + \"s paused=\" + v.paused : \"no video\"; })()")); }
  await go("https://www.youtube.com/"); await sleep(9000);
  for (let i = 0; i < 4; i++) { await js("scrollBy(0, 2500)"); await sleep(2500); }
  console.log(await js(`(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const kids = [...(document.querySelector("ytd-rich-grid-renderer #contents")?.children || [])];
    const rows = []; let row = null;
    for (const el of kids) {
      if (el.tagName !== "YTD-RICH-ITEM-RENDERER") { if (vis(el)) { rows.push("[" + el.tagName.toLowerCase().replace("ytd-", "") + "]"); row = null; } continue; }
      if (!vis(el)) continue;
      const y = Math.round(el.getBoundingClientRect().top + scrollY);
      if (!row || row.y !== y) { row = { y, n: 0 }; rows.push(row); }
      row.n++;
    }
    const ads = [...document.querySelectorAll("ytd-ad-slot-renderer")];
    return JSON.stringify({ videosWatched: ${vids.length}, adSlots: ads.length, visibleAdSlots: ads.filter(vis).length, rows: rows.slice(0, 12).map((r) => r.n ?? r).join(" ") });
  })()`));
  await js("scrollTo(0, 0)"); await sleep(1000);
  const { data } = await bidi("browsingContext.captureScreenshot", { context });
  await writeFile(shot, Buffer.from(data, "base64"));
} finally { ff.kill(); await sleep(1500); await rm(profile, { recursive: true, force: true }); }
