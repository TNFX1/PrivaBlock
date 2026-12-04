# PrivaBlock UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the popup and settings page with the "hedgehog's back" design and show blocked ads and trackers separately, on both Firefox and Chromium.

**Architecture:** The ads/trackers split and the quill window are pure functions in `src/core`, unit tested. Each background keeps or derives a per-tab tally and returns it from `getStats`. The popup and settings pages are static HTML/CSS/JS that only render what `getStats`/`getSettings` return.

**Tech Stack:** Plain ES modules, no dependencies, `node:test`, WebExtension APIs (Firefox MV2 `webRequest`, Chromium MV3 `declarativeNetRequest`).

**Spec:** `docs/superpowers/specs/2026-11-10-ui-redesign-design.md`. Mockups (local only): `.superpowers/brainstorm/4157-1794295032/content/popup-quills-v2.html`, `settings-quill-style.html`. Copy colours, sizes and spacing from the mockups' `<style>` blocks.

## Global Constraints

- Do not commit or push. The owner commits when they ask. No AI attribution anywhere.
- The working tree already holds an uncommitted Chromium count fix (`src/chromium/background.js`, `tools/build.mjs`, `tests/browser/chromium-smoke.mjs`). Build on it; do not revert it.
- No new dependencies. Node 22 or newer.
- Never `innerHTML`; build nodes with `el()` from `src/ui/common.js` (SVG with `document.createElementNS`).
- Every new label exists in `src/_locales/en/messages.json` and `src/_locales/tr/messages.json`. Sentence case, no uppercase labels.
- Turkish word for tracker is "izleyici" (already used in `extDescription`), not "takipçi".
- Field blue `#2f5bea` in both themes. Off grey `#3a465c` (dark), `#8a96aa` (light). Tracker quill `#c3d1ff` (dark), `#9db4ff` (light). Panel `#172238` (dark), `#ffffff` (light).
- A full quill row is 23.
- Keep every existing element id in `settings.html` so `settings.js` keeps working.

## Review Focus

1. A count that is a multiple of 23 (23, 46, 2300) draws a full row of 23 quills, not an empty edge.
2. A block whose source is unknown (custom list id, a list removed from the catalogue, `undefined` from a cosmetic hit) counts as an ad and never throws.
3. Storage written by 3.0.0 (no `showBadge`, no `dailyAds`/`dailyTrackers`): badge stays on, the daily sentence shows numbers, never `NaN` or `undefined`.
4. A 60-character hostname in the popup is cut with an ellipsis and the switch stays fully visible.
5. The popup's one-second refresh gets `null` from the background (worker restarting): the popup shows the unavailable state, does not throw, and recovers on the next tick; a refresh never overwrites a switch the user is in the middle of flipping.

---

### Task 1: Core: kinds, tally, quill window, `showBadge`

**Files:**
- Modify: `src/core/lists.js` (add `kindOf`)
- Create: `src/core/quills.js`
- Modify: `src/core/runtime.js` (`loadSettings` reads `showBadge`)
- Test: `tests/core.test.mjs`

**Interfaces (produced):**
- `kindOf(sourceId: string | undefined): "ad" | "tracker"` in `lists.js`. Tracker when `LISTS[sourceId]?.group` is `"privacy"` or `"adsPrivacy"`; otherwise ad.
- In `quills.js`:
  - `ROW = 23`
  - `newTally(): { ads: 0, trackers: 0, recent: [] }`
  - `addBlocked(tally, kind, n = 1): void`. Adds `n` to the kind's total; for each of the `n`, if `recent.length === ROW` empties `recent` first, then pushes `kind`.
  - `tallyFrom(kinds: string[]): tally`. `newTally()` folded with `addBlocked` over `kinds`.
  - `quillShape(i: number): { h: number, lean: number }`. Deterministic from `i`: `h` in 11..26, `lean` in 0.35..0.75. Use a small integer hash of `i` (no `Math.random`).
- `loadSettings` result gains `showBadge: boolean`, `true` unless storage holds exactly `false`.

- [ ] **Step 1: Write the failing tests** in `tests/core.test.mjs`

```js
test("kindOf splits by list group", () => {
  assert.equal(kindOf("easylist"), "ad");
  assert.equal(kindOf("ublock"), "ad");
  assert.equal(kindOf("easyCookie"), "ad");
  assert.equal(kindOf("easyprivacy"), "tracker");
  assert.equal(kindOf("hagezi"), "tracker");
  assert.equal(kindOf("user"), "ad");
  assert.equal(kindOf("custom-abc"), "ad");
  assert.equal(kindOf(undefined), "ad");
});

test("quill row fills to 23 then starts again", () => {
  const shown = (n) => tallyFrom(Array(n).fill("ad")).recent.length;
  assert.deepEqual([0, 1, 23, 24, 46, 47, 2300].map(shown), [0, 1, 23, 1, 23, 1, 23]);
});

test("tally keeps totals and the newest kinds in order", () => {
  const t = tallyFrom([...Array(23).fill("ad"), "tracker", "ad"]);
  assert.deepEqual([t.ads, t.trackers, t.recent], [24, 1, ["tracker", "ad"]]);
  addBlocked(t, "tracker", 3);
  assert.deepEqual([t.trackers, t.recent.length], [4, 5]);
});

test("quillShape is stable and in range", () => {
  for (let i = 0; i < 23; i++) {
    const a = quillShape(i);
    assert.deepEqual(a, quillShape(i));
    assert.ok(a.h >= 11 && a.h <= 26 && a.lean >= 0.35 && a.lean <= 0.75);
  }
  assert.notEqual(quillShape(0).h, quillShape(1).h);
});

test("showBadge defaults on, also for 3.0.0 storage", async () => {
  const storage = (data) => ({ get: async () => data });
  assert.equal((await loadSettings(storage({}))).showBadge, true);
  assert.equal((await loadSettings(storage({ showBadge: false }))).showBadge, false);
});
```

- [ ] **Step 2: Run** `npm test`. Expected: the five new tests fail (missing exports).
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** `npm test`. Expected: all pass (11 old + 5 new).

---

### Task 2: Firefox background

**Files:**
- Modify: `src/firefox/background.js` (stats & badge section around lines 123-155, `getStats` around 215-226, the settings update handler, startup load around 337)

**Interfaces:**
- Consumes: `kindOf`, `newTally`, `addBlocked` from Task 1; `settings.showBadge`.
- Produces: `getStats` reply gains `ads`, `trackers`, `recent` (array, at most 23), `dailyAds`, `dailyTrackers`; `pageBlocked` stays and equals `ads + trackers`; `dailyBlocked` stays and equals `dailyAds + dailyTrackers`.

- [ ] **Step 1: Replace the per-tab number with a tally.** `state.tabCounts` maps tabId → tally. `countBlocked(tabId, kind, n = 1)` calls `addBlocked` and adds to `state.dailyAds` or `state.dailyTrackers`. Network blocks pass `kindOf(filter?.source)`; cosmetic hits pass `"ad"`. Grep every caller of `countBlocked` and `tabCounts` and update each. Navigation (`tabs.onUpdated` with `status === "loading"` and a `url`) sets a fresh `newTally()`.
- [ ] **Step 2: Daily split.** Persist `{ day, dailyAds, dailyTrackers }` in the existing flush. On startup, if the stored day matches and `dailyAds` is missing, take `dailyAds = Number(dailyBlocked) || 0` and `dailyTrackers = 0` (3.0.0 storage). Day rollover zeroes both.
- [ ] **Step 3: Badge.** `updateBadge` writes empty text when `state.settings.showBadge` is false. When the setting changes, refresh the badge of every tab in `state.tabCounts`.
- [ ] **Step 4: `getStats`** returns the fields listed under Produces; an unknown tab returns zeros and `recent: []`.
- [ ] **Step 5: Run** `npm test` and `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 node tests/browser/firefox-smoke.mjs`. Expected: both pass as before (new smoke checks come in Task 6).

---

### Task 3: Chromium background

**Files:**
- Modify: `src/chromium/background.js` (`getStats`, `updateSetting`, startup near line 249)

**Interfaces:**
- Consumes: `kindOf`, `tallyFrom`; `matchedOnTab(tabId)` (already in the working tree, returns `{ time, action, source }[]`); `settings.showBadge`.
- Produces: `getStats` reply gains `ads`, `trackers`, `recent`; `pageBlocked` equals `ads + trackers`. No daily fields (`dailyStats` capability stays `false`).

- [ ] **Step 1: `getStats`.** Take the `block` matches, sort by `time` ascending, map `source` through `kindOf`, pass to `tallyFrom`.
- [ ] **Step 2: Badge.** At startup and whenever `showBadge` changes: `chrome.action.setExtensionActionOptions({ displayActionCountAsBadgeText: settings.showBadge })`.
- [ ] **Step 3: Run** `npm test`, `npm run build`, `node tests/browser/chromium-smoke.mjs`. Expected: all pass, including the existing "popup counts blocked requests on the page" check.

Note on the split: which ruleset Chromium credits when two equal-priority rules match is unspecified, and on Firefox host rules are checked before pattern rules (`Engine.match`), so a request in both EasyList and HaGeZi can be credited either way. That is the approximation the spec accepts; do not add logic to "fix" it.

---

### Task 4: Popup

**Files:**
- Rewrite: `src/ui/popup.html`, `src/ui/popup.css`, `src/ui/popup.js`
- Modify: `src/_locales/en/messages.json`, `src/_locales/tr/messages.json`

**Interfaces:**
- Consumes: `getStats` fields from Tasks 2-3, `getCapabilities().dailyStats`, `quillShape` and `ROW` from Task 1, existing `setSiteEnabled`, `openLogger`.

Structure (ids are used by the smoke tests in Task 6):

```
body[data-state="on|empty|off|page|unavailable"]
  section.field
    span#site            input#siteSwitch (role=switch)
    strong#count         p#caption
    svg#quills (aria-hidden)
  section.list
    div#adsRow      → #ads
    div#trackersRow → #trackers
    div#todayRow    → #today
    button#logger   button#settings
```

- [ ] **Step 1: Strings.** Add, in both languages:

| key | en | tr |
|---|---|---|
| `popupCaption` | requests blocked on this page | istek bu sayfada engellendi |
| `popupCaptionEmpty` | Nothing to block on this page yet | Bu sayfada engellenecek bir şey çıkmadı |
| `popupOff` | Off | Kapalı |
| `popupCaptionOff` | Nothing is blocked on this site | Bu sitede hiçbir şey engellenmiyor |
| `popupCaptionPage` | Browser pages can't be filtered | Tarayıcı sayfaları filtrelenemez |
| `popupAds` | Ads | Reklam |
| `popupTrackers` | Trackers | İzleyici |
| `popupToday` | Today | Bugün |

Reuse `popupLogger`, `popupSettings`, `popupSiteProtection`, `popupUnavailable`. Delete keys the popup no longer uses only after grepping `src/` for other users.

- [ ] **Step 2: Markup and styles** from the mockup. Body width 290 px. Hostname: one line, `text-overflow: ellipsis`, `min-width: 0`; the switch has `flex: none`. The states table in the spec decides what each `data-state` shows: rows `#adsRow`/`#trackersRow` only in `on`; `#siteSwitch` hidden in `page` and `unavailable`; `#todayRow` hidden unless `dailyStats`; in `off` the count element shows `popupOff` at 40 px.
- [ ] **Step 3: `render(stats, caps)`** picks the state: `null` stats → `unavailable`; `!stats.web` → `page`; `stats.siteDisabled` → `off`; `pageBlocked === 0` → `empty`; else `on`. It fills texts with `formatNumber` and calls `drawQuills(stats.recent)`.
- [ ] **Step 4: `drawQuills(kinds)`.** SVG `viewBox="0 0 300 26"`, `preserveAspectRatio="none"`. Slot width `w = 300 / ROW`. Quill `i` is a polygon `(i*w + 0.12w, 26) (i*w + lean*w, 26 - h) ((i+1)*w - 0.12w, 26)` with class `ad` or `tracker`. Skip the redraw when `kinds.join()` equals the last drawn value.
- [ ] **Step 5: Refresh.** Call `render` on open and every 1000 ms. Skip a tick while a `setSiteEnabled` call is in flight. A tick that gets `null` renders `unavailable` and the next good tick restores the page.
- [ ] **Step 6: Check by hand.** `npm run build`, then load `dist/firefox` (about:debugging) and `dist/chromium` (helium-browser, unpacked). Open the popup on a news site, on a site with protection off, on `about:blank`/new tab, in light and dark system theme, in English and Turkish. Paste a 60-character hostname into `#site` from devtools and confirm the ellipsis and the visible switch.

---

### Task 5: Settings page

**Files:**
- Modify: `src/ui/settings.html`, `src/ui/settings.css`, `src/ui/settings.js`
- Modify: `src/_locales/en/messages.json`, `src/_locales/tr/messages.json`
- Modify: `src/ui/theme.css` only if a shared control needs it (do not change the logger's look)

**Interfaces:**
- Consumes: `getSettings().showBadge`, the existing settings update message, `getStats().dailyAds/dailyTrackers/dailyBlocked`, `getCapabilities()`.

- [ ] **Step 1: Layout.** `nav.side` (logo `../icons/icon.svg`, name, five links `#protection`, `#lists`, `#filters`, `#sites`, `#about`, version at the bottom) and `main` holding five `section[data-section]`. Move the existing blocks without renaming ids:

| Section | Existing blocks |
|---|---|
| protection | `#profiles`, new badge row, `#privacySection` row (`#fingerprint`) |
| lists | `#ruleCount`, `#update`, `#listsHint`, `#listWarning`, `#lists`, `#addListForm`, `#customLists` |
| filters | `#myFilters`, `#dynamicLimit`, `#saveMyFilters` |
| sites | `#disabledSites` |
| about | version, the split note, `#diagnosticsHint`, `#benchmark`, `#benchmarkResult` |

Profiles render as three radio rows (real `input type="radio"` in one group) instead of cards. No `.card` on this page. Below 640 px the sidebar is a horizontal row.

- [ ] **Step 2: Section switching.** `showSection(location.hash.slice(1))` on load and on `hashchange`; an unknown or empty hash shows `protection`. The active link gets `aria-current="page"`; hidden sections use the `hidden` attribute.
- [ ] **Step 3: New controls.** "Show count on the icon" switch bound to `showBadge` through the existing update message. Daily sentence, shown only when `dailyStats`: `settingsToday` with three placeholders.
- [ ] **Step 4: Strings**, both languages:

| key | en | tr |
|---|---|---|
| `navProtection` | Protection | Koruma |
| `navLists` | Lists | Listeler |
| `navFilters` | My filters | Filtrelerim |
| `navSites` | Sites | Siteler |
| `navAbout` | About | Hakkında |
| `settingsToday` | Today $1 requests were blocked: $2 ads, $3 trackers. | Bugün $1 istek engellendi: $2 reklam, $3 izleyici. |
| `badgeTitle` | Show count on the icon | İkonda sayı göster |
| `badgeHint` | The number of requests blocked on the page appears on the toolbar icon | Sayfada engellenen istek sayısı araç çubuğu ikonunda görünür |
| `aboutSplit` | Requests blocked by a privacy list count as trackers, the rest as ads. The split is approximate. | Gizlilik listelerinin engellediği istekler izleyici, diğerleri reklam sayılır. Ayrım yaklaşıktır. |

- [ ] **Step 5: Check by hand** in both browsers: every section opens from the sidebar and from a pasted `#lists` URL, `#nonsense` shows Protection, each moved control still saves (toggle a list, add and remove a custom list, apply a filter, re-enable a site), the badge switch hides and restores the toolbar number, keyboard Tab reaches every control with a visible focus ring.

---

### Task 6: Smoke tests, screenshots, notes

**Files:**
- Modify: `tests/browser/firefox-smoke.mjs`, `tests/browser/chromium-smoke.mjs`
- Modify: `CLAUDE.md` (UI line and open items), `README.md` screenshots only if the owner asks

- [ ] **Step 1: Add checks** to both smoke tests, next to the existing stats checks:

```js
check("ads + trackers equal the page total", stats.ads + stats.trackers === stats.pageBlocked, JSON.stringify(stats));
check("quill row holds at most 23", Array.isArray(stats.recent) && stats.recent.length <= 23 && stats.recent.length === ((stats.pageBlocked - 1) % 23) + 1);
check("quills are ads or trackers", stats.recent.every((k) => k === "ad" || k === "tracker"));
```

The second check assumes `pageBlocked > 0`, which the tests' page guarantees. Firefox only: after a navigation of the test tab to a page with nothing blocked, `stats.pageBlocked === 0 && stats.recent.length === 0`. Both: with the site disabled, the popup page has `document.body.dataset.state === "off"`. Change the popup screenshot size to 290 wide.

- [ ] **Step 2: Run everything.**

```
npm test
npm run build
MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 node tests/browser/firefox-smoke.mjs
node tests/browser/chromium-smoke.mjs
```

Expected: all pass. The known `--lang tr` navigation failure in the Chromium smoke is pre-existing and out of scope.

- [ ] **Step 3: Look at the screenshots** the smoke tests write (popup and settings, both browsers) and compare with the mockups. Fix what differs.
- [ ] **Step 4: Update `CLAUDE.md`**: the `src/ui/` line (quill popup, sidebar settings), and remove nothing from the open items.
- [ ] **Step 5: Stop.** Report results to the owner. Do not commit.
