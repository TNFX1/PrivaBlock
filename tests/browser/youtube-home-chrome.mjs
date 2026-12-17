// YouTube home in Chrome for Testing: search, open two videos, then home; prints ad cells and cells per row (a row of 2 = a hole).
//   node tests/browser/youtube-home-chrome.mjs ~/.cache/chrome-for-testing/chrome <dist/chromium|/nonexistent> <throwaway profile dir> <shot.png>
// Needs playwright-core (~/.npm/_npx/9833c18b2d85bc59). Chrome is spawned and attached over CDP: launched by Playwright, YouTube shows no ads.
// Launches a browser on a profile copy (no playwright flags), attaches over CDP and measures YouTube home.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.HOME + "/.npm/_npx/9833c18b2d85bc59/node_modules/")("playwright-core");
const [bin, ext, prof, shot] = process.argv.slice(2);
const p = spawn(bin, ["--headless=new", `--user-data-dir=${prof}`, "--remote-debugging-port=9335", "--window-size=1400,1000", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 6000));
try {
  const b = await chromium.connectOverCDP("http://127.0.0.1:9335");
  const ctx = b.contexts()[0];
  console.log("browser", b.version(), "workers", ctx.serviceWorkers().length);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto("https://www.youtube.com/results?search_query=" + (process.env.Q || "minecraft"), { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(6000);
  await page.mouse.wheel(0, 1500); await page.waitForTimeout(2000);
  const v = await page.$$eval("ytd-video-renderer a#thumbnail[href^='/watch']", (as) => as.slice(0, 2).map((a) => a.href));
  for (const u of v) { await page.goto(u, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(12000); }
  await page.goto("https://www.youtube.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(9000);
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(2500); }
  const info = await page.evaluate(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const kids = [...(document.querySelector("ytd-rich-grid-renderer #contents")?.children || [])];
    const ads = [...document.querySelectorAll("ytd-ad-slot-renderer")];
    const rows = []; let row = null;
    for (const el of kids) {
      if (el.tagName !== "YTD-RICH-ITEM-RENDERER") { if (vis(el)) { rows.push(`[${el.tagName.toLowerCase().replace("ytd-", "")}]`); row = null; } continue; }
      if (!vis(el)) continue;
      const y = Math.round(el.getBoundingClientRect().top + scrollY);
      if (!row || row.y !== y) { row = { y, n: 0 }; rows.push(row); }
      row.n++;
    }
    return { signedIn: !document.querySelector('a[href*="ServiceLogin"]'), adSlots: ads.length, visibleAdSlots: ads.filter(vis).length, adCells: kids.filter((k) => k.querySelector("ytd-ad-slot-renderer")).length, visibleAdCells: kids.filter((k) => k.querySelector("ytd-ad-slot-renderer") && vis(k)).length, rows: rows.map((r) => r.n ?? r).join(" ") };
  });
  console.log(JSON.stringify(info));
  const ad = null; await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(1000);
  if (ad) { await page.evaluate((el) => { (el.nextElementSibling || el).scrollIntoView({ block: "center" }); }, ad); await page.waitForTimeout(1500); }
  await page.screenshot({ path: shot });
  await b.close().catch(() => {});
} finally { p.kill(); }
