# PrivaBlock

Ad and tracker blocker for Firefox and Chromium browsers (MPL-2.0). Current release: 3.4.8 (tag `v3.4.8`, GitHub release with both zips; Firefox build on AMO). Changes are listed in `docs/CHANGELOG.md`.

## Layout

- `src/core/`: shared engine (filter parser, matcher, public suffix list, list catalog, DNR conversion, settings)
- `src/firefox/`: MV2, blocking `webRequest`, persistent background page
- `src/chromium/`: MV3, declarativeNetRequest. Lists are compiled into static rulesets at build time. User filters, custom lists and per-site disable become dynamic rules.
- `src/content/`: cosmetic filtering (`content.js`), procedural filters (`procedural.js`, same isolated world), scriptlets (`scriptlets-main.js`, world MAIN; the calls reach it through a `data-privablock-sl` attribute + event from the isolated-world handoff in `src/core/scriptlets.js`), element picker (`picker.js`, injected on demand; the background builds the `host##selector` rule from the sender's URL).
- Scriptlet delivery: Firefox registers handoff code per shard of hosts with `contentScripts.register`; Chromium registers `scriptlets/<list>-<n>.js` (built by `tools/build.mjs`) with `scripting.registerContentScripts`. Chromium user filters/custom lists send their scriptlets with the `getCosmetic` reply (late). Only names in `src/core/scriptlets.js` are parsed; `trusted-*` only from lists marked `trusted` (uBO's own). Hosts written `site.*` (uBO entities) have no match pattern: their calls go into separate shards that run on every page, and the handoff picks them by guessing the public suffix as the last one or two labels.
- `src/ui/`: popup, settings and logger pages. The popup is a blue field with the page's blocked count and a row of white quills (one per blocked request, at most 23), then (Firefox only) today's total. Ads and trackers are not shown separately. The toolbar number is the same blocked count (Chromium: set by the background; the browser's automatic action count is off because it also counts every request the GPC header rule touches). Settings is a page with a sidebar (Protection, Lists, My filters, Sites, About), one section shown at a time by URL hash. English and Turkish (`src/_locales`), same look as PrivaVault (IBM Plex, light and dark themes).
- `src/icons/`: `icon.svg` is the source of truth. The PNGs (16/32/48/96/128 px, plus unused `-off` variants) are rendered from it with `rsvg-convert`.
- `src/lists/`: lists shipped inside the extension (`fixes.txt` = list `privablockFixes`: narrow exceptions and fixes for what other lists break or miss, each with a comment). Catalog entries with a `url` starting with `/` are read from here by the build and, on Firefox, fetched from the package (never cached).
- Link cleaning: `$removeparam` filters are their own kind (`parseList` → `removeparams` / `removeparamExceptions`); `Engine.cleanUrl()` strips them (Firefox redirects requests to it; both builds use it for the *Copy clean link* menu). Chromium turns the enabled lists' removeparam lines (`removeparamText` in `cosmetic/<id>.json`) plus user filters into dynamic DNR rules with `removeparamRules()`. Chromium applies only one redirect rule per request, so those rules never overlap: one per site with the global names folded in, one global rule for the rest.
- Privacy report: `src/core/report.js` maps a blocked request's host to a company (`src/core/companies-data.js`, generated from AdGuard companiesdb, CC BY-SA 4.0, by `npm run update-companies`). Each background keeps the page's companies with its count and a 7-day week in `storage.local.report` (site → company → count; never private tabs or switched-off sites; deleted when `reportEnabled` is turned off; not in backups). Messages `getReport`, `setReportEnabled`, `clearReport`; `getStats().companies`.
- Regional lists (`group: "regional"`, `lang`) are on by default when `chrome.i18n.getUILanguage()` matches (`enabledLists(profile, overrides, lang)`).
- Firefox starter lists: the build copies the default profile's downloaded lists (and regional ones) to `lists/starter/` with `index.json` (build time, ids). On first run (no cached copy) or when a download fails with no cache, `cachedOrFetched` uses them; the build time as `updated` makes them refresh right after.
- `google-ima` scriptlet: its body in `scriptlets-main.js` is an empty marker; the build (and the scriptlet test) inline `src/redirects/google-ima.js` there, so the stand-in exists once.
- `tools/build.mjs`: builds `dist/firefox` and `dist/chromium`. It makes zips only if `zip` is installed; CI makes them.
- Design spec: `docs/superpowers/specs/2026-11-08-privablock-3-design.md`

## Commands

- `npm test`: unit tests (node:test)
- `npm run build`: build both browsers into `dist/`
- `node tests/browser/firefox-smoke.mjs`: headless Firefox over WebDriver BiDi (needs `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS`)
- `node tests/browser/realworld.mjs [--only a,b] [--out DIR]`: real sites in headless Helium three ways (no blocker / PrivaBlock / Helium's uBO, turned on and off per throwaway profile): blocked, leaked trackers, visible ads, page errors with messages, video start time. Nothing opens on screen. Note: the owner's network DNS (AdGuard Home) also blocks hosts, so some breakage shows in every mode.
- `node tests/browser/chromium-smoke.mjs`: Chrome over CDP. The test browser is Chrome for Testing in `~/.cache/chrome-for-testing/chrome` (install: `npx @puppeteer/browsers install chrome@stable --path ~/.cache/chrome-for-testing`, then repoint the `chrome` symlink); branded Chrome ignores `--load-extension`, Helium bundles uBO. YouTube ads only show when it is not driven by Playwright launch flags: spawn it and attach over CDP.
- `tests/browser/youtube-home-{firefox,chrome}.mjs`: live YouTube home check (ad cells, holes in the grid). Run with and without the extension; logged out, the home page fills only after a search and two watched videos (the scripts do that).
- `node tools/build.mjs --offline`: build from the cached lists when `filters.adtidy.org` is flaky
- `npm run update-psl`: refresh the public suffix list

Requires Node 22 or newer.

## Decisions (made by the owner)

- On Chromium, follow the uBlock Origin Lite model (static DNR rulesets).
- Fingerprinting protection (Firefox resistFingerprinting) is opt-in and off by default.
- The UI is English and Turkish, with light and dark themes.

## Conventions

- No Claude or AI attribution in commits or PRs (no `Co-Authored-By: Claude`, no "Generated with Claude Code").
- Commit only when asked, and push only when asked.

## Open items

- Releases: bump `version` in `package.json` (the manifests say 0.0.0; the build fills it in), add a `docs/CHANGELOG.md` entry, push a `v*` tag; CI creates the GitHub release with both zips. AMO refuses a version number it has seen before, so never reuse one.
- Weekly CI run (Monday 04:00 UTC, or a manual run on `main`): rebuilds Chromium with fresh lists and publishes a `lists-<version>.<YYDDD>` release with only the Chromium zip, not marked latest. Firefox fetches lists itself. CI also runs both smoke tests (Chrome for Testing via `browser-actions/setup-chrome`).
- Stores: a `v*` tag also submits to AMO and the Chrome Web Store from CI once the keys are repository secrets (`docs/STORES.md`); without them those steps are skipped and the store is updated by hand. Chrome Web Store: 3.4.0 was rejected on 2026-11-30 for keyword spam (other products' and lists' names in the description); the description now names no other product or brand. A rejected version can't be resubmitted: a new version number is needed (3.4.1). A version in review blocks the next submission. The privacy policy URL that passes its check is the raw.githubusercontent.com one.
- The live count on Chromium (popup and toolbar) also counts requests blocked by other blockers (Helium's uBO), since the error event does not say who blocked.
