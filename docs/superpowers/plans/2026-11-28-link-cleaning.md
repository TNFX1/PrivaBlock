# Link cleaning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PrivaBlock applies `$removeparam` filters while browsing, ships AdGuard – URL Tracking on by default, and adds a "Copy clean link" context menu.

**Architecture:** The parser yields removeparam filters as their own kind; `Engine` gets `addRemoveparams` + `cleanUrl`. Firefox redirects requests to `cleanUrl()`. Chromium converts the enabled lists' removeparam filters (shipped in `cosmetic/<id>.json`) plus user filters into dynamic DNR `queryTransform` rules at runtime, so per-list toggles and cross-list exceptions work. The copy menu uses `cleanUrl` in both builds.

**Tech Stack:** plain ES modules, node:test, MV2 webRequest (Firefox), MV3 DNR (Chromium).

**Spec:** `docs/superpowers/specs/2026-11-28-link-cleaning-design.md`

## Global Constraints

- New list id `adguardUrlTracking`, name "AdGuard – URL Tracking", url `https://filters.adtidy.org/extension/ublock/filters/17.txt`, group `privacy`, in BASE (every profile).
- Menu text: en "Copy clean link", tr "Temiz linki kopyala".
- Per-site switch and `@@…$removeparam` exceptions turn cleaning off; never a redirect loop.
- Removeparam DNR rules use `PRIORITY.block` (same priority: a block wins over a redirect; allow rules win).
- No network requests of our own (no short-link expansion). Release 3.2.0.

## Review Focus

- URL with a fragment (`?utm_source=x#top`): fragment kept → test in Task 2.
- Last parameter removed (`/a?utm_source=x` → `/a`, no dangling `?`) → Task 2.
- Parameter names are case-sensitive as in uBO; values with encoded `&` (`a=%26`) untouched → Task 2.
- Page disabled in Settings > Sites: no cleaning, copy menu returns the URL unchanged → Task 4.
- `regex`/`~name` forms on Chromium: skipped, not misapplied → Task 3.

---

### Task 1: Parse `$removeparam`

**Files:** Modify `src/core/filters.js` (parseOptions, parseNetworkFilter, parseList). Test: `tests/core.test.mjs`.

**Produces:** network filter field `removeparam: { all: true } | { name } | { regex: RegExp } | { not: name } | { notRegex: RegExp }`; `queryprune` is an alias. A filter with removeparam may have an empty pattern (means every URL). `parseList` output gains `removeparams: []`, `removeparamExceptions: []` (exceptions = `@@` lines with removeparam).

- [ ] Tests `removeparam: forms` — `$removeparam=utm_source` → `{name:"utm_source"}`, pattern `""`; `||youtube.com^$removeparam=si` keeps pattern; `$removeparam=/^utm_/` → regex; `$removeparam=~id` → not; `$removeparam` → all; `$queryprune=x` same as removeparam; `@@||a.com^$removeparam=ref` lands in removeparamExceptions; they never land in `network`/`exceptions`.
- [ ] Run `npm test` → fails; implement; run → passes. Commit.

### Task 2: `Engine.cleanUrl`

**Files:** Modify `src/core/engine.js`. Test: `tests/core.test.mjs`.

**Consumes:** Task 1 filters. **Produces:** `engine.addRemoveparams(rules, exceptions)` (also called from `add(parsed)`), `engine.cleanUrl({ url, pageHost, type = "document" }) → string | null` (null = nothing to remove). Matching uses the same `applies(filter, ctx)` as blocking (pattern, domain, party, types; empty pattern matches all). A bare matching exception disables all removal for that URL; a named one disables that name.

- [ ] Tests: `https://x.com/a?utm_source=1&id=2#top` → `https://x.com/a?id=2#top`; `?utm_source=1` → no `?`; `?a=%26&utm_source=1` keeps `a=%26`; `UTM_SOURCE` not removed by `utm_source`; exception `@@||x.com^$removeparam=utm_source` → null; domain-scoped rule doesn't touch other domains; regex and `~` forms work.
- [ ] Fail → implement with `URL`/`URLSearchParams`-free string splitting (keep original encoding) → pass. Commit.

### Task 3: DNR conversion

**Files:** Modify `src/core/dnr.js`. Test: `tests/core.test.mjs`.

**Produces:** `removeparamRules(filters, exceptions, firstId) → { rules, skipped }`. Only `{name}` filters convert; group names by identical condition into one rule `{ priority: PRIORITY.block, action: { type: "redirect", redirect: { transform: { queryTransform: { removeParams: [...] } } } }, condition }`, condition built like `filterToRule` (urlFilter/requestDomains, initiatorDomains, resourceTypes; no types → `["main_frame","sub_frame","xmlhttprequest","script","image","other"]` is NOT set — leave resourceTypes empty but add `"main_frame"` explicitly since DNR excludes it by default: `resourceTypes: ["main_frame","sub_frame"]` for typeless filters). Exceptions: unscoped named → name dropped; scoped (requestDomain) named → that name goes into its own rule with `excludedRequestDomains`; bare scoped → `excludedRequestDomains` on every rule; others skipped.

- [ ] Tests: two global names → one rule with both; regex form → skipped count 1; `@@||a.com^$removeparam=si` → rule for `si` has `excludedRequestDomains:["a.com"]`.
- [ ] Fail → implement → pass. Commit.

### Task 4: Wire both browsers + list + menu

**Files:** `src/core/lists.js`, `tools/build.mjs` (add `removeparams`, `removeparamExceptions` to `cosmetic/<id>.json`), `src/chromium/background.js` (applyDynamicRules appends `removeparamRules` from enabled lists + user/custom texts after the existing rules, respecting MAX_DYNAMIC; `cosmeticEngine()` also `addRemoveparams`), `src/firefox/background.js` (`onBeforeRequest`: for main_frame and non-blocked requests, `cleanUrl` → `{ redirectUrl }` when not site-disabled), both manifests (`contextMenus`, Firefox also `clipboardWrite`), context menu in both backgrounds (`chrome.contextMenus.create({ id: "copyCleanLink", contexts: ["link","page"] })`; Chromium writes via `chrome.scripting.executeScript` with `navigator.clipboard.writeText`, Firefox via `navigator.clipboard.writeText` in the background), `src/_locales/{en,tr}/messages.json` (`copyCleanLink`), smoke tests (one check each: navigation to `/?utm_source=x&id=1` on the test server ends at `/?id=1` with a user filter `$removeparam=utm_source`), `tests/core.test.mjs` (catalog test: adguardUrlTracking in every profile).

- [ ] Unit tests for the catalog → fail → implement → pass.
- [ ] `npm run build`, both smoke tests headless; new check passes (the known AdGuard-Home-DNS failure excepted).
- [ ] Commit.

### Task 5: Release 3.2.0

- [ ] `package.json` 3.2.0, CHANGELOG section, README feature line, CLAUDE.md layout note; tag `v3.2.0`, push (owner asked to ship).
