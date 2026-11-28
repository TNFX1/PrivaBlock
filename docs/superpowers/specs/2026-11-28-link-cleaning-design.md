# Link cleaning in PrivaBlock (3.2)

## Why

The owner wanted a "PrivaLink" app that strips tracking parameters from links. It was folded into
PrivaBlock instead: the filter lists PrivaBlock already uses contain `$removeparam` rules, but the
parser skips them, so links are never cleaned. Sharing links is the main use (YouTube `si=`,
Instagram `igsh=`, `utm_*`, `fbclid`).

## Goals

1. Apply `$removeparam` filters while browsing (both browsers).
2. Add **AdGuard – URL Tracking** (`https://filters.adtidy.org/extension/ublock/filters/17.txt`),
   group `privacy`, on by default in every profile.
3. Right-click a link (or the page) → **Copy clean link** / **Temiz linki kopyala**: the address with
   every parameter the active lists would remove taken out, copied to the clipboard.

## Non-goals / anti-goals

- No short-link expansion (bit.ly etc.): it would contact the short-link server before the user
  clicks. PrivaBlock sends nothing on its own.
- Never break a page: if a cleaned navigation fails to load or loops, the filter is wrong, not the
  page. Exceptions (`@@…$removeparam`) and the per-site switch must turn cleaning off.

## Approaches considered

1. **`$removeparam` support + AdGuard URL Tracking + copy menu** — chosen by the owner. Lists are
   maintained upstream and updated weekly.
2. Own hard-coded parameter list — simpler, but stale and misses site-specific parameters.
3. Copy menu only — smallest, but nothing is cleaned while browsing.

## Design

- **Parser** (`src/core/filters.js`): accept `removeparam` (`=name`, `=/regex/flags`, `=~name`,
  bare = remove all) as a new filter kind; `queryprune` is its old alias. Unsupported forms stay
  skipped and counted.
- **Engine** (`src/core/engine.js`): `cleanUrl(url, pageHost, type)` → cleaned URL or null, honouring
  domain/type/party options, exceptions and the site switch. Pure, unit-tested.
- **Firefox** (`src/firefox/background.js`): in `onBeforeRequest`, for `main_frame`, `sub_frame` and
  other types the filters name, redirect to `cleanUrl()` when it differs. Guard against redirect
  loops (cleaned URL is a fixed point).
- **Chromium** (`src/core/dnr.js`, build): plain names → DNR `redirect` with
  `transform.queryTransform.removeParams`; regex and `~name` forms are skipped (DNR can't express
  them), counted in the build output. Exceptions → `allow` rules at a priority above the redirect.
  Per-site disable already outranks everything.
- **Copy clean link**: a `contextMenus` item on links and pages in both builds, using
  `engine.cleanUrl` on Firefox; on Chromium the background has no engine for static lists, so it
  uses a small cleaner built from the same lists' plain-name `$removeparam` rules at build time
  (shipped as JSON). Copy through the clipboard from the page (`navigator.clipboard.writeText` in an
  injected function), no new permission beyond `contextMenus` + `clipboardWrite` if needed.
- **UI**: list appears under Privacy in Settings; popup unchanged. Strings in en + tr.
- **Tests**: parser and `cleanUrl` unit tests; DNR conversion test; one smoke check per browser that
  a `?utm_source=x&id=1` navigation lands on `?id=1`.
- **Release**: 3.2.0, CHANGELOG, README feature line.

## Left to the builder

Exact priorities, logging of cleaned requests in the logger page, and whether the popup counts
cleaned links (default: no).
