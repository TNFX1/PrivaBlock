# Privacy Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show, in plain words, which companies' trackers PrivaBlock blocked on the current page (popup) and over the last 7 days (Settings → Report).

**Architecture:** Blocked requests are mapped to a company at block time (Firefox `onBeforeRequest`, Chromium `onErrorOccurred`/surrogate `onBeforeRedirect`) with a bundled domain→company table from AdGuard companiesdb. Pure aggregation lives in `src/core/report.js`; each background keeps per-tab company counts next to its existing tab count and a 7-day `storage.local.report` store.

**Tech Stack:** Plain ES modules, WebExtensions (MV2 Firefox, MV3 Chromium), node:test. No dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-privacy-report-design.md`

## Global Constraints

- No network request for the report; company data ships in the package (`src/core/companies-data.js`).
- Week store keeps site names for 7 days in `storage.local` only; switch `reportEnabled` default **on**; turning it off deletes the store immediately and stops recording.
- Never record private/incognito tabs or sites switched off.
- Backup export leaves the report data out (the `reportEnabled` switch may be backed up like `showBadge`).
- Wording says "tried to" (only blocked requests are known). English and Turkish (`src/_locales/{en,tr}`); TR term for tracker is "izleyici".
- UI uses the existing plain rows/type; no cards or stat tiles.
- Data attribution: "Company data: AdGuard companiesdb (CC BY-SA 4.0)" in the data file header, About section and README.
- No AI attribution in commits; commit only when the owner asks. The "Commit" steps below are skipped unless the owner has asked; nothing is pushed.

## Review Focus

- A page that blocks only unknown hosts: popup shows the count but no company line (not "0 companies").
- Midnight rollover and day 8: the oldest day drops on the next write/read, never shows 8 days.
- Turning the report off while a page keeps blocking: nothing is written afterwards (a pending flush must not resurrect it).
- A subdomain of a tracker domain (`static.hotjar.com`) and a non-tracker host ending in one (`nothotjar.com`) — suffix walk must split on dots only.
- Chromium worker restart: per-tab companies survive with the count in `storage.session` (same lifetime as the count).

---

### Task 1: Company table and lookup

**Files:**
- Create: `tools/update-companies.mjs`, `src/core/companies-data.js` (generated), `src/core/report.js`
- Modify: `package.json` (script `update-companies`)
- Test: `tests/core.test.mjs`

**Interfaces:**
- Produces: `companies-data.js` default export `{ updated: string, names: string[], kinds: string[], domains: { [domain]: number } }` — `domains` maps to an index into `names`; `kinds[i]` is the shown category key of company `i`.
- Produces (report.js): `companyOf(host: string) → number` (index, or -1); `companyName(i) → string`; `companyKind(i) → string`.

- [ ] **Step 1: Write failing tests** in `tests/core.test.mjs`:

```js
test("companyOf: suffix walk on whole labels", () => {
  assert.equal(companyName(companyOf("static.hotjar.com")), "Hotjar");
  assert.equal(companyOf("nothotjar.com"), -1);
  assert.equal(companyName(companyOf("connect.facebook.net")), "Meta Platforms");
  assert.equal(companyKind(companyOf("www.google-analytics.com")), companyKind(companyOf("doubleclick.net"))); // one kind per company
  assert.equal(companyOf(""), -1);
});
```

- [ ] **Step 2:** `node --test tests/core.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Write `tools/update-companies.mjs`**: fetch `https://raw.githubusercontent.com/AdguardTeam/companiesdb/main/dist/trackers.json` and `.../companies.json`; for each `trackerDomains[d] = trackerId` → `trackers[trackerId].companyId` → company name (fallback: tracker name); strip a trailing legal suffix with `/,?\s+(?:Inc\.?|LLC|Ltd\.?|Limited|GmbH|Corp\.?|Corporation|S\.A\.|AG|B\.V\.)$/i`; company kind = the most frequent category among its trackers, grouped:
  `advertising|pornvertising → ads`, `site_analytics|mobile_analytics|telemetry → analytics`, `social_media → social`, `customer_interaction → chat`, `comments → comments`, `audio_video_player → video`, anything else → `other`. Write `src/core/companies-data.js` with a header comment (source URLs, `timeUpdated`, "CC BY-SA 4.0, AdGuard Software Ltd") and `export default {…}` as compact JSON. Add `"update-companies": "node tools/update-companies.mjs"` to `package.json`. Run it once.
- [ ] **Step 4: Implement** `companyOf/companyName/companyKind` in `src/core/report.js` (walk `a.b.c` → `b.c` → `c`, like `hostAndParents` in engine.js).
- [ ] **Step 5:** `npm test` → all pass; `wc -c src/core/companies-data.js` → under 200 KB.
- [ ] **Step 6: Commit** `git add tools/update-companies.mjs src/core/companies-data.js src/core/report.js package.json tests/core.test.mjs && git commit -m "Company table for the privacy report"`

### Task 2: Week store and page summary (pure)

**Files:**
- Modify: `src/core/report.js`
- Test: `tests/core.test.mjs`

**Interfaces:**
- Consumes: Task 1 lookups.
- Produces:
  - `addHit(week: object, day: "YYYY-MM-DD", site: string, company: number) → week` (mutates and returns; `week[day][site][company]++`; company -1 ignored)
  - `prune(week, today: "YYYY-MM-DD") → week` (drops keys older than 6 days before `today`; i.e. 7 days including today)
  - `summary(week, today) → { blocked: number, companies: [{ name, kind, n }], sites: [{ site, companies: number, n }] }` — prunes first; `companies` all, sorted by `n` desc then name; `sites` top 5 by distinct companies desc then `n`; `blocked` = total hits.
  - `pageCompanies(counts: { [company]: number }) → [{ name, kind, n }]` sorted like `summary.companies`.

- [ ] **Step 1: Write failing tests:**

```js
test("report week: add, prune at 7 days, summary order", () => {
  const g = companyOf("doubleclick.net"), h = companyOf("hotjar.com");
  let w = {};
  for (let i = 0; i < 3; i++) addHit(w, "2026-11-29", "a.com", g);
  addHit(w, "2026-11-29", "b.com", h); addHit(w, "2026-11-29", "b.com", g);
  addHit(w, "2026-11-22", "old.com", h);   // 7 days before: dropped
  addHit(w, "2026-11-23", "c.com", h);     // 6 days before: kept
  addHit(w, "2026-11-29", "a.com", -1);    // unknown: ignored
  const s = summary(w, "2026-11-29");
  assert.equal(s.blocked, 6);
  assert.deepEqual(s.companies.map((c) => [c.name, c.n]), [["Google", 4], ["Hotjar", 2]]);
  assert.deepEqual(s.sites.map((x) => [x.site, x.companies]), [["b.com", 2], ["a.com", 1], ["c.com", 1]]);
  assert.equal(Object.keys(prune(w, "2026-11-29")).includes("2026-11-22"), false);
  assert.deepEqual(pageCompanies({ [h]: 1, [g]: 5 }).map((c) => c.name), ["Google", "Hotjar"]);
});
```

- [ ] **Step 2:** run → FAIL. **Step 3:** implement (dates compared as `Date.UTC` day numbers). **Step 4:** `npm test` → pass. **Step 5: Commit** "Privacy report: week store and summary".

### Task 3: Firefox recording and messages

**Files:**
- Modify: `src/firefox/background.js` (`countBlocked` call site ~178, `tabs.onUpdated` reset ~265, `getStats` ~339, handlers), `src/core/runtime.js` (`loadSettings` + `BACKUP_KEYS` + backup values: `reportEnabled`, default `true`)
- Test: `tests/browser/firefox-smoke.mjs`, `tests/core.test.mjs` (settings default)

**Interfaces:**
- Consumes: `companyOf`, `addHit`, `prune`, `summary`, `pageCompanies`; `today()` from runtime.js; `siteOf` from psl.js.
- Produces messages (same on Chromium in Task 4):
  - `getStats` adds `companies: [{ name, kind, n }]` (active tab)
  - `getReport` → `{ enabled: boolean, ...summary }`
  - `setReportEnabled({ enabled })` → `{ ok: true }`; off = `storage.local.remove("report")` and in-memory week `{}`
  - `clearReport` → `{ ok: true }`

- [ ] **Step 1: Failing checks.** `tests/core.test.mjs`: `loadSettings` on empty storage gives `reportEnabled === true`. Firefox smoke after the probe page loads:

```js
const pageStats = await send("getStats", {}, popup);
check("report: the page's blocked trackers are named by company", pageStats.companies?.some((c) => c.name === "Hotjar"), JSON.stringify(pageStats.companies));
const week = await send("getReport", {}, popup);
check("report: the week names the site and the company", week.enabled && week.companies.some((c) => c.name === "Hotjar") && week.sites.some((s) => s.site === "127.0.0.1"), JSON.stringify(week));
await send("setReportEnabled", { enabled: false }, popup);
const off = await send("getReport", {}, popup);
check("report: switching it off empties it", !off.enabled && off.blocked === 0, JSON.stringify(off));
await send("setReportEnabled", { enabled: true }, popup);
```

- [ ] **Step 2:** `npm test` and `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 node tests/browser/firefox-smoke.mjs` (after `node tools/build.mjs --offline`) → new checks FAIL.
- [ ] **Step 3: Implement.** In `onBeforeRequest`, where a block is counted, call `recordHit(d.tabId, requestHost, pageHost, d.incognito)`: per-tab `state.tabCompanies: Map<tabId, {[company]: n}>` (reset wherever `state.tabCounts` is reset to 0); week `state.report` loaded at start from `storage.local.report`, `addHit` only when `reportEnabled && !incognito && !siteDisabled(pageHost)`, site = `siteOf(pageHost)`; flush with its own timer (reuse `STATS_FLUSH_MS`), and the flush writes only if still enabled. Settings change of `reportEnabled` to false clears memory + storage.
- [ ] **Step 4:** unit + Firefox smoke → new checks PASS (only the known DNS "site switch off" check may fail locally).
- [ ] **Step 5: Commit** "Privacy report: Firefox recording".

### Task 4: Chromium recording and messages

**Files:**
- Modify: `src/chromium/background.js` (`onErrorOccurred` ~223, surrogate `onBeforeRedirect`, `newDocument`/`shownDocument` reset, `getStats` ~312, handlers)
- Test: `tests/browser/chromium-smoke.mjs`

**Interfaces:**
- Consumes: as Task 3; same four messages and shapes.

- [ ] **Step 1: Failing checks** in chromium-smoke, using its `sendIn(statsPage, …)` helper and the test tab id: `getStats({tabId}).companies` includes Hotjar; `getReport` names Hotjar and site `127.0.0.1`; off empties it. Same three check names as Task 3.
- [ ] **Step 2:** `node tools/build.mjs --offline && node tests/browser/chromium-smoke.mjs` → FAIL.
- [ ] **Step 3: Implement.** Per-tab companies live in the existing `tabCounts` entry as `c.co = {[company]: n}` (reset together with `n` in `newDocument`/`shownDocument`; prerender hits go to `c.preCo[doc]` like `c.pre`). Week store as on Firefox (load from `storage.local.report`, debounced write, write only if enabled). Top site per tab: a `Map<tabId, {site, incognito}>` filled from `chrome.tabs.onUpdated` (`change.url`) and `chrome.tabs.get` on first miss; skip incognito and switched-off sites.
- [ ] **Step 4:** smoke → PASS (except the local DNS check). **Step 5: Commit** "Privacy report: Chromium recording".

### Task 5: Popup line and list

**Files:**
- Modify: `src/ui/popup.html`, `src/ui/popup.js`, `src/ui/popup.css`, `src/_locales/en/messages.json`, `src/_locales/tr/messages.json`

**Interfaces:**
- Consumes: `getStats().companies`.

- [ ] **Step 1:** Add under `#quills` a button `#companies` (hidden when `companies` is empty or state ≠ `on`) reading `$1 companies: A, B, C +N` (three names max); click toggles `#companyList` (rows in `.list`, above Logger: name, kind word, count). Messages (en / tr):
  `popupCompanies` "$COUNT$ companies: $NAMES$" / "$COUNT$ şirket: $NAMES$"; `popupCompaniesOne` "1 company: $NAMES$" / "1 şirket: $NAMES$"; `kindAds` advertising / reklam; `kindAnalytics` analytics / analiz; `kindSocial` social media / sosyal medya; `kindChat` customer chat / müşteri sohbeti; `kindComments` comments / yorumlar; `kindVideo` video player / video oynatıcı; `kindOther` other / diğer. `title` of the button: "Companies whose trackers were blocked on this page" / "Bu sayfada izleyicileri engellenen şirketler".
- [ ] **Step 2:** build, run both smoke tests (popup screenshots via `--shots`) and look at light/dark: line fits in one row, truncates with ellipsis; list rows match existing `.row`.
- [ ] **Step 3: Commit** "Privacy report: popup".

### Task 6: Settings Report section, docs

**Files:**
- Modify: `src/ui/settings.html` (new `<a href="#report">` between Sites and About; `<section data-section="report">`), `src/ui/settings.js`, `src/ui/settings.css`, both `_locales`, `README.md`, `docs/CHANGELOG.md` (Unreleased), `PRIVACY.md`

**Interfaces:**
- Consumes: `getReport`, `setReportEnabled`, `clearReport`.

- [ ] **Step 1:** Section content per spec sketch: lede "N tracking attempts blocked in the last 7 days, from M companies." / "Son 7 günde M şirketten N izleme denemesi engellendi."; two plain lists "Who tried most" / "En çok deneyenler" (top 10 companies, kind word muted, count) and "Where" / "Nerede" (top 5 sites, "K companies" / "K şirket"); switch row "Keep a weekly report" / "Haftalık raporu tut" with hint "Stays in this browser, never sent anywhere." / "Bu tarayıcıda kalır, hiçbir yere gönderilmez."; button "Clear" / "Temizle"; empty state "Nothing blocked yet this week." / "Bu hafta henüz bir şey engellenmedi.". About: attribution line. Nav label `navReport` "Report" / "Rapor".
- [ ] **Step 2:** PRIVACY.md: what the report stores, where, for how long, how to turn it off. README (EN + TR feature bullets, license line for the company data), CHANGELOG Unreleased entry.
- [ ] **Step 3:** build; smoke tests green (except local DNS check); screenshots of Settings → Report light/dark for the owner.
- [ ] **Step 4: Commit** "Privacy report: settings section and docs".
