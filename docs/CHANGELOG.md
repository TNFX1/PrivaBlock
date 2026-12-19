# Changelog

## 3.4.8 — 2026-12-19

- Settings → *My protected sites*: an address pasted from the address bar (`https://www.mybank.com/login`) is
  saved as its site name. Before, the whole address was kept and that site got no fake-site warning at all.

## 3.4.7 — 2026-12-19

- Chromium: the toolbar number is the page's blocked count again, the same as the popup. Since 3.4.4 it was
  the browser's own count of rule matches, which also took in every request that got the Global Privacy
  Control header: on a busy page it showed about every request (YouTube: 126 against 5 blocked).
- Popup: smaller. Less room above and below the count, slimmer rows, and Logger and Settings share one line at
  the bottom.
- Popup: *Report* at the bottom opens a GitHub issue for something the lists let through (only the site name
  goes into it).
- Popup wording: the two element buttons say how long they last (*Hide an element permanently*, *Remove an element
  temporarily*), and the data line under the count reads *About 705 kB of data saved*.

## 3.4.6 — 2026-12-18

- Chromium: redirect links (mail click trackers, affiliate hops) now go straight to the real address, as on
  Firefox (about 210 list rules).
- Popup in English: the third site switch is called *Media* ("Video & audio" didn't fit).
- AMP links open the publisher's own page: Google's AMP copies are redirected (both browsers), and an AMP page
  on the publisher's site goes to the normal version it names.
- Popup: a tracking grade next to the companies row, A to F, from the number of tracking companies and the
  requests they made (each company a point, requests on a log scale, so one busy company can't reach F); *Settings > Report*
  shows the same grade next to each site. Opening the companies list says which numbers gave the grade.
- Fake-site warning (both browsers, on by default): an address made to look like a known bank, state service
  or big shop (look-alike letters, digits for letters, the brand name with a hyphen, the brand's address put in
  front of another site, one typo in a long name) lands on a warning page first. About 90 Turkish and global
  brands; a domain the company list says the brand owns (google-analytics.com) is never flagged. *My protected
  sites* (Settings > Protection) adds your own bank or work sign-in. The page itself was redrawn: a hedgehog,
  what to do next, and why the warning showed.
- A password field on a page without https shows a note while you type (local addresses are left alone).
- A program or archive downloaded from a suspected fake site (opened anyway) asks before it downloads. *Open it anyway* lets it through until the browser closes.
- Chromium: optional fingerprinting protection (Settings > Protection, off by default). Canvas and audio
  read-backs get a faint change that differs per site, so the browser no longer looks the same everywhere.

## 3.4.5 — 2026-12-17

- Popup: the "data not downloaded" line no longer runs into the row of quills.

## 3.4.4 — 2026-12-17

- Cookie banners: where a site uses a known consent tool, PrivaBlock now presses its *Reject all* button
  (before, the banner was only hidden, which gives the site no answer). Settings > *Reject cookie banners*.
- Global Privacy Control: every request carries `Sec-GPC: 1` and pages see `navigator.globalPrivacyControl`.
- Popup: **Something broken on this site?** turns protection off there and reloads, then asks whether that
  fixed it (keep it off, turn it back on, or report the site on GitHub).
- Popup: an estimate of the data the blocked requests would have downloaded (Firefox also for today).

- More of the lists' rules now work: regex filters (`/…/`, about 300), `$csp` (stops pop-under tabs and
  miners on the sites the lists name), page-wide rules such as `*$frame,domain=…` and, on Firefox,
  `$redirect-rule` on them and HTML filtering (`##^`, 69 rules: scripts taken out of a page before it runs).
- Popup: **Block on this site** switches for JavaScript, web fonts, and video and audio, kept per site.
- Popup: **Remove an element now** takes away what you click until the page reloads; nothing is saved.
  Also a keyboard command (set its keys in the browser's extension shortcuts).
- A visit to a site a list blocks whole now stops at a PrivaBlock page with *Go back* and *Open it anyway*
  (before, the site opened and only its parts were blocked).
- YouTube home: an ad cell no longer leaves a gap in the grid. The ads are taken out of the page's data
  (new scriptlet `json-prune-var`), so the row fills with videos also when a Shorts shelf follows it.
- Fewer "turn off your ad blocker" walls: new scriptlets `trusted-suppress-native-method`,
  `trusted-override-element-method`, `trusted-create-html` and `prevent-innerHTML` (about 60 list rules).
- Firefox: trackers hidden under a site's own subdomain (`metrics.site.com` pointing to a tracker by DNS
  alias) are now blocked. Needs the `dns` permission.
- Firefox: regex rules with lookahead (about 50) and `@@…$redirect-rule` exceptions (46) now work.
- Chromium: regex rules the browser's engine refuses are left out one by one; about 30 of them, tied to
  particular sites, are kept in a looser form it accepts.

- Settings > Lists no longer warns "Many lists are on" with the Balanced profile (it did whenever the browser
  language added regional lists). The warning now shows only when more lists are on than Strict turns on.

## 3.4.3 — 2026-12-16

- New list **PrivaBlock – Türkiye**, on by default when the browser is in Turkish: hides the KVKK and
  cookie notices that stayed on screen on Turkish sites (Sözcü, Haber7, Sporx, Ajansspor, Turkuvaz sites
  such as Takvim and Sabah). Hiding a notice gives no consent.

## 3.4.2 — 2026-12-15

- Firefox: the default lists ship inside the extension, so a new install blocks from the first page,
  also without network. They are replaced by fresh downloads right after.
- New scriptlet `google-ima` (also `google-ima.js`, `google-ima3`): the page gets PrivaBlock's IMA SDK
  stand-in, which answers every ad request with "no ads". 36 list rules that were ignored before
  (video players such as tabii.com's).

## 3.4.1 — 2026-12-02

- Same extension as 3.4.0, with the latest filter lists. Released so it can be sent to the Chrome Web Store
  again (3.4.0 was turned down there for its store description, which has been rewritten). Store
  submissions now come from CI.

## 3.4.0 — 2026-11-29

- Privacy report: the popup names the companies whose trackers were blocked on the page, with what they
  do (advertising, analytics, social media…); *Settings > Report* shows the last 7 days: who tried most
  and the sites where most companies tried. Kept in the browser for 7 days, never in private windows,
  can be turned off or cleared. Company data from AdGuard companiesdb (CC BY-SA 4.0), shipped inside.

## 3.3.0 — 2026-11-29

More uBlock Origin filter syntax; unsupported lines in the default lists drop from 1,852 to 1,003.

- `$urlskip` (Firefox): tracking redirect links (mail click trackers, Google result links, affiliate
  hops) open their real destination directly.
- `$denyallow`, `$method` and `$all` network options (both browsers; on Chromium `$all` adds no
  popup blocking).
- New scriptlets: `href-sanitizer`, `set-attr`, `set-cookie-reload`, `m3u-prune`, `xml-prune`,
  `prevent-refresh`, `no-requestAnimationFrame-if`; from uBlock Origin's own lists only:
  `trusted-set-attr`, `trusted-set-cookie(-reload)`, `trusted-replace-argument`,
  `trusted-replace-outbound-text`, `trusted-prevent-fetch`.
- `site.*` domains (uBO/AdGuard "entity" form: the site under any domain ending) now work in hiding
  rules, scriptlets and `$domain=`. Thousands of list rules for sites that keep changing domains
  (many Turkish film and series sites) were silently ignored before; hdfilmcehennemi's banners above
  and below the player were one case. Chromium: such rules in `$domain=` network filters still can't
  be expressed and are skipped.
- `set-local-storage-item` / `set-session-storage-item` with `$remove$` accept a `/regex/` key.
- `no-fetch-if` accepts the `emptyStr`, `true`, `false` and `length:n` response bodies.

## 3.2.0 — 2026-11-28

- Link cleaning: tracking parameters are removed from addresses before the page loads
  (`$removeparam` filters, as in uBlock Origin). New list **AdGuard – URL Tracking**, on in every
  profile, and the built-in fixes list adds the standard `utm_*` tags and YouTube's `si`.
  On Chromium only plain parameter names are supported (no regex forms).
- Right-click a link or a page: **Copy clean link** copies the address without its tracking parameters.
- New permissions: `contextMenus` and `clipboardWrite` (for the copy menu).

## 3.1.4 — 2026-11-28

- New list group "Regional" with AdGuard – Turkish. Like uBlock Origin, it is on by default when the
  browser's language is Turkish. It closes the empty ad slots at the top of Hürriyet, Sözcü and
  Habertürk and hides Turkish ad networks' boxes.
- New built-in list "PrivaBlock – Fixes" (on in every profile, shipped inside the extension):
  - Kanal D and atv live TV start again: their country checks (`geoloc.hurriyet.com.tr`,
    `ipcheck.tmgrup.com.tr`) were blocked by HaGeZi, so the players never loaded.
  - Kanal D: no more script errors from AdGuard Turkish's `adservice` stand-in.
  - Milliyet: the empty ad slot at the top is hidden.
- `tests/browser/realworld.mjs`: real sites in headless Helium with no blocker, PrivaBlock alone and
  Helium's uBlock Origin alone (blocked requests, leaked trackers, visible ads, page errors, video start).

## 3.1.3 — 2026-11-14

- Chromium: built with this week's filter lists. From now on a Chromium build with fresh lists is
  published every week as a `lists-…` release (Firefox downloads lists by itself).
- Every change is now checked in real Firefox and Chrome before release (CI smoke tests).

## 3.1.2 — 2026-11-11

(3.1.1 was never released: the number had already been used on AMO.)

### Blocking
- Generic element hiding (`##.ad`), looked up from the classes and ids a page has, with
  `@@$generichide`, `$elemhide` and `$specifichide`.
- `$popup`: tabs a page opens to blocked addresses are closed.
- `$redirect` / `$redirect-rule` to PrivaBlock's own stand-in resources (empty files, silent media,
  Google IMA, GPT, GTM, Analytics, AdSense, apstag and more). On Chromium only `$redirect` is supported.
- `$badfilter` across lists.
- Adblock Warning Removal List against "turn off your ad blocker" walls, plus the `nobab`, `nofab` and
  `popads-dummy` scriptlets.

### Scriptlets
- Closer to uBlock Origin: wrapped functions still look native, XHR edits go through a subclass, legacy
  JSONPath rules behave as in uBO, `replace-node-text` patterns match uBO's.

### Fixes
- Firefox: at start-up, web requests wait until the lists and scriptlets are in place (at most 15 s);
  scriptlet sets are replaced without a gap.
- Chromium: requests answered with a stand-in resource count as blocked.

## 3.1.0 — 2026-11-11

- Scriptlets (`##+js(…)`) run inside the page: PrivaBlock's own implementation of the common uBO
  scriptlets, including `json-prune` / `json-edit` on fetch and XHR responses.
- Trusted-only filters, accepted only from uBlock Origin's own lists: `trusted-*` scriptlets,
  `replace-node-text` and `$replace=` (Firefox). Together they keep video ads off YouTube.
- Procedural cosmetic filters (`:has-text`, `:upward`, `:remove`, `:style`…).
- Element picker (popup or <kbd>Alt+Shift+H</kbd>) and a keyboard shortcut to switch a site off.
- Back up and restore settings, lists and filters (Settings > About).
- Firefox for Android.
- Chromium: a site switched off from Settings clears its toolbar count.
- The build falls back to the cached copy when a list download fails.

## 3.0.0 — 2026-11-10

A rewrite: one code base, two builds.

- **Firefox** keeps blocking `webRequest` (Manifest V2). **Chromium** browsers (Manifest V3) get the
  lists compiled to `declarativeNetRequest` rule sets at build time; your filters, custom lists and
  per-site switches become dynamic rules.
- New popup: the page's blocked count with a row of quills, one per blocked request. New settings page
  with a sidebar (Protection, Lists, My filters, Sites, About) and a "Show count on the icon" switch.
  New logger. English and Turkish, light and dark themes.
- New logo.
- Chromium: the blocked count is counted live per tab; the toolbar shows the browser's own count.
- Fixes from 2.x: lists now refresh daily; cosmetic rules are fetched once per frame instead of on every
  page change; statistics are written every 5 s instead of per request; first/third party uses the Public
  Suffix List (`.com.tr`, `.co.uk`); host exclusions in cosmetic rules work; regex filters are skipped
  instead of misapplied; mislabelled HaGeZi lists corrected.
- Fingerprinting protection (Firefox) is opt-in and no longer turned back on by itself.
- Firefox: setting changes apply before the popup or settings page re-renders, and a change made during
  a list rebuild is no longer dropped.
- 2.x settings are migrated.
