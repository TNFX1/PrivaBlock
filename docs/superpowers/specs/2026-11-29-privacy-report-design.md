# Privacy report — design

Date: 2026-11-29. Status: waiting for the owner's approval.

## Why

PrivaBlock blocks what uBlock Origin blocks; the owner wants something uBO doesn't give ordinary people.
uBO's logger is a developer tool: addresses and filters. This report tells the same story in plain words:
*which companies* tried to follow you on this page, and over the last week. It fits the PrivaApps promise
("we show you what is said about you, in plain words", as PrivaClean does for files).

## Goals

- Popup: under the page's count, one line naming the companies whose trackers were blocked on this page
  ("6 companies: Google, Meta, Yandex +3"). Tapping it lists them, each with what it is (advertising,
  analytics, social media…) and how many requests.
- Settings: a new **Report** section with the last 7 days: how many tracking attempts were blocked, how
  many companies, the companies that tried most, and the sites where most companies tried.
- Works the same on Firefox and Chromium. English and Turkish.

## Non-goals

- Counting trackers that were *not* blocked (we can't know them reliably; wording is "tried to").
- Exporting or sharing the report, charts, notifications, anything older than 7 days.
- Uploaded-photo cleaning and the Turkish-sites test: dropped by the owner.

## Anti-goals (a failure even if it works)

- Any network request for the report. Company data ships inside the extension.
- History leaving the browser, or kept in private windows.
- Card/stat-tile dashboard look (the owner rejected that style for this product). The report uses the
  existing plain rows and type of the popup and settings.

## Decisions by the owner

- Weekly view keeps **site names for 7 days, in the browser only**, with an on/off switch in Settings,
  **on by default**. Turning it off deletes the stored week at once and stops recording. (Per-page company
  lists in the popup don't need history and stay on.)
- Approach: map each blocked request to a company **at the moment it is blocked** (below).

## Approaches considered

1. **Map at block time (chosen).** Firefox: in `onBeforeRequest` where `countBlocked` runs. Chromium: in the
   `webRequest.onErrorOccurred` (`ERR_BLOCKED_BY_CLIENT`) and surrogate `onBeforeRedirect` listeners that
   already feed the live count. No new permission.
2. Derive from the logger: Firefox keeps the log only while the logger is open, so the report would be empty.
3. Chromium `getMatchedRules`: limited to 20 calls per 10 minutes (the cause of the old popup-count bug).

## Data

- Source: AdGuard **companiesdb** (`dist/trackers.json` + `dist/companies.json`), CC BY-SA 4.0. Attribution in
  README, the About section and the data file's header comment.
- `tools/update-companies.mjs` (like `update-psl`) downloads both files and writes `src/core/companies-data.js`:
  `{ companies: [name…], categories: [key…], domains: { "doubleclick.net": [companyIndex, categoryIndex], … } }`.
  Expected size ~120–150 KB. Refreshed by hand before releases.
- Lookup `companyOf(host)`: walk `a.b.example.com` → `b.example.com` → `example.com`; first hit wins.
  Blocked requests with no match count toward the page total only ("+ others" isn't shown as a company).
- Categories shown to people, grouped: advertising (advertising, pornvertising), analytics (site_analytics,
  mobile_analytics, telemetry), social media, customer chat (customer_interaction), comments, video player,
  other (everything else). Translated in `_locales`.

## Recording

- Pure functions in `src/core/report.js` (unit-tested, no browser APIs):
  - `companyOf(host)`
  - `addHit(week, day, site, companyIndex)` → updated week object
  - `prune(week, today)` → drops days older than 7
  - `summary(week)` → `{ blocked, companies: [{name, category, n}], sites: [{site, companies, n}] }` (top 5 each)
- Week store: `storage.local.report = { "2026-11-29": { "hurriyet.com.tr": { "12": 40, "57": 3 } }, … }`
  (company index → count). Written at most every few seconds (as the daily total is now).
- Site key: the registrable domain of the tab's top page (`siteOf`), not the request's frame.
- Per-page companies: kept with the tab's existing count and reset with it on a new document
  (Firefox: next to `state.tabCounts`; Chromium: inside the `tabCounts` entry in `storage.session`).
- Not recorded: private/incognito tabs, sites the user switched off, and anything while the switch is off.
- Chromium caveat (same as the count today): blocks by other blockers in the browser are reported too.

## Interface

Popup (existing blue field; one new line under the caption, plain text, no chips):

```
 hurriyet.com.tr                    (on)
 46
 blocked on this page
 /\/\/\/\/\/\/\/\/\/\/\/\  (quills)
 6 companies: Google, Meta, Yandex +3  ›
```

Tapping the line expands a plain list in the white part of the popup, above Logger/Settings:

```
 Google          advertising   18
 Meta            social media   9
 Yandex          analytics      6
 …
```

Settings → new **Report** item in the sidebar (between Sites and About):

```
 Last 7 days
 1,240 tracking attempts blocked, from 38 companies.

 Who tried most                    Where
 Google            612             hurriyet.com.tr   14 companies
 Meta              201             sozcu.com.tr      11 companies
 …                                 …

 [x] Keep a weekly report (stays in this browser)        [Clear]
```

The quill row stays as it is. Turkish copy: "Bu sayfada 6 şirket seni izlemeye çalıştı", "Son 7 gün",
"Engellenen izleme denemesi". Exact wording is the builder's call, reviewed in both languages.

## Messages

- `getStats` gains `companies: [{ name, category, n }]` for the active tab.
- New `getReport` → `summary(...)` plus `enabled`; `setReportEnabled({ enabled })`; `clearReport`.
- Backup export/import leaves the report out.

## Tests

- Unit: `companyOf` suffix walk, `addHit`/`prune`/`summary` (7-day edge, top-5 ordering, clear).
- Firefox and Chromium smoke: the test page's blocked Hotjar request shows "Hotjar" in `getStats().companies`
  and in `getReport()`; switching the report off empties it.
- Screenshots of popup and Report section in light/dark for the owner's review before release.

## Left to the builder

Exact copy, spacing and the expand/collapse detail in the popup; flush interval; how Chromium learns the
tab's top site (tab URL cache vs `chrome.tabs.get`); where the attribution line sits in About.
