<div align="center">

<img src="src/icons/icon.svg" width="120" alt="PrivaBlock">

# PrivaBlock

**Blocks ads and trackers in Firefox and Chromium browsers. No account, no analytics.**

[![Build](https://github.com/TNFX1/PrivaBlock/actions/workflows/build.yml/badge.svg)](https://github.com/TNFX1/PrivaBlock/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/license-MPL--2.0-2f5bea)](LICENSE)
[![Website](https://img.shields.io/badge/website-tnfx1.github.io-2f5bea)](https://tnfx1.github.io/#block)

[Install](#install) · [How it works](#how-it-works) · [Privacy](#privacy) · [Build](#build) · [Türkçe](#türkçe)

Part of the [PrivaApps](https://tnfx1.github.io) family with [PrivaVault](https://github.com/TNFX1/PrivaVault) and [PrivaClean](https://github.com/TNFX1/PrivaClean).

<img src="docs/images/popup.png" width="49%" alt="The PrivaBlock popup on a news page in the light theme: 46 requests blocked, a row of white quills, today's total, Logger and Settings"> <img src="docs/images/popup-dark.png" width="49%" alt="The same popup in the dark theme">

</div>

## What it does

- **Blocks ads and trackers** with well-known filter lists: uBlock filters, EasyList, EasyPrivacy, HaGeZi, AdGuard,
  and the Adblock Warning Removal List against "turn off your ad blocker" walls. AdGuard – Turkish and
  PrivaBlock – Türkiye (KVKK and cookie notices on Turkish sites) are on by default when your browser is
  in Turkish, and PrivaBlock's own *Fixes* list repairs sites the other
  lists break or miss (Turkish TV live streams, film and series sites).
- **Hides leftover ad boxes and sticky ad bars** on pages (site-specific and generic element hiding),
  including YouTube's ad slots, and runs the lists' procedural rules (`:has-text()`, `:upward()`…).
- **Closes pop-up ad tabs** that pages open (`$popup` filters).
- **Skips redirect links** (Firefox): mail click trackers and affiliate hops go straight to the real
  address (`$urlskip`).
- **Cleans links**: tracking parameters (`utm_*`, `fbclid`, YouTube's `si`, Instagram's `igsh`…) are removed from
  addresses before pages load (`$removeparam` filters, AdGuard – URL Tracking), and right-clicking a link
  gives *Copy clean link*.
- **Scriptlets**: the lists' `+js()` rules that defuse anti-adblock walls, pop-ups and cookie banners
  inside the page (PrivaBlock's own implementation of the common ones).
- **Element picker**: click any part of a page to hide it from then on (popup, or <kbd>Alt+Shift+H</kbd>).
- **Rejects cookie banners**: where a site uses a known consent tool (OneTrust, Cookiebot, Didomi, Usercentrics,
  Quantcast and others), PrivaBlock presses its *Reject all* button, so the site gets an answer instead of a
  hidden banner. It can be turned off in Settings.
- **Global Privacy Control**: every site is told you don't want your data sold or shared (`Sec-GPC: 1` and
  `navigator.globalPrivacyControl`).
- **Something broken on this site?** in the popup turns protection off there and reloads; then *keep it off*,
  *turn it back on*, or report the site.
- **Data not downloaded**: the popup estimates what the blocked requests would have cost (about 15 kB each).
- **Remove an element now**: click things on a page to make them go away until you reload; nothing is saved.
- **Per-site switches** in the popup: block JavaScript, web fonts, or video and audio on one site.
- **Blocked-site page**: a visit to a site a list blocks whole stops at a PrivaBlock page that says so, with
  *Go back* and *Open it anyway* (strict blocking, as in uBlock Origin).
- **Three profiles**: Light, Balanced (default) and Strict, or pick lists one by one.
- **Your own rules** in Adblock syntax, and any public filter list by URL.
- **Privacy report in plain words**: the popup names the companies whose trackers were blocked on the
  page ("6 companies: Google, Meta, Yandex +3"), and *Settings > Report* shows the last 7 days: who tried
  most and on which sites. It stays in your browser and can be turned off.
- **Shows what it blocked**: a count on the toolbar icon, and in the popup the page's total with a row
  of quills, one per blocked request (Firefox also shows today's total).
- **Turn it off per site** from the switch in the popup (or a keyboard shortcut you set).
- **Backup**: save your settings, lists and filters to a file and restore them in another browser.
- **Logger** that shows what was blocked on a tab and which list blocked it.
- **Optional fingerprinting protection** on Firefox, off by default.
- English and Turkish; light and dark theme follow your system.

## Install

| Browser | How |
| --- | --- |
| Firefox (desktop and Android) | [addons.mozilla.org/firefox/addon/privablock](https://addons.mozilla.org/firefox/addon/privablock/) |
| Chrome, Brave, Edge, Vivaldi, Helium… | Not in the Chrome Web Store yet. Download `privablock-chromium-*.zip` from [Releases](https://github.com/TNFX1/PrivaBlock/releases), unzip it, open `chrome://extensions`, turn on *Developer mode*, *Load unpacked*, pick the folder. |

## Uninstall

| Browser | How |
| --- | --- |
| Firefox (desktop) | `about:addons` → PrivaBlock → **⋯ → Remove** |
| Firefox (Android) | Menu → **Extensions** → PrivaBlock → **Remove** |
| Chrome, Brave, Edge, Vivaldi, Helium… | `chrome://extensions` → PrivaBlock → **Remove**, then delete the folder you unzipped |

The browser deletes PrivaBlock's settings and counters together with the extension; nothing is left on disk.

## How it works

PrivaBlock works differently in the two browser families, because they give extensions different tools.

| | Firefox | Chromium |
| --- | --- | --- |
| Engine | Every request is checked by PrivaBlock (blocking `webRequest`, Manifest V2) | The browser applies rule sets compiled from the lists (`declarativeNetRequest`, Manifest V3) |
| Filter lists | Downloaded from their publishers, refreshed daily; the default lists also ship inside, so a new install blocks from the first page, even offline | Built into the extension, refreshed with each PrivaBlock release (rebuilt weekly) |
| Your filters & custom lists | Unlimited | Up to the browser's 30,000-rule limit (you're told when it's reached) |
| Logger | Every request, allowed or blocked, with the matching filter | Blocked requests and the list that blocked them (Chromium doesn't report the address) |
| Blocked count | Counted by PrivaBlock as it blocks | Toolbar: the browser's own count. Popup: counted live from blocked-request events (`webRequest`, read-only), which also include requests blocked by other content blockers |
| Fingerprinting protection | Optional: turns on Firefox's own *resist fingerprinting* (off by default) | — |

Supported filter syntax: network filters (`||example.com^`, `$third-party`, `$domain=`, resource types,
`$important`, `@@` exceptions, `$popup`, `$redirect` / `$redirect-rule` to PrivaBlock's own stand-in
resources (including a Google IMA stand-in for video players), `$badfilter`, `$generichide` / `$elemhide`,
`$removeparam`, `$urlskip` (Firefox), `$denyallow`, `$method`, `$all`, `$csp`, regex filters `/…/`, page-wide
filters such as `*$frame,domain=`), `site.*` domains (the site under any
domain ending, for sites that keep moving),
hosts files, element hiding both site-specific (`example.com##.ad`) and generic (`##.ad`, looked up from the
classes and ids a page has, as uBO does), procedural
cosmetics (`:has-text`, `:upward`, `:matches-css`, `:xpath`, `:remove`, `:style`…, also AdGuard's `#?#`),
HTML filtering (`##^`, Firefox: elements taken out of the page's HTML before it is shown)
and scriptlets (`##+js(…)`: set-constant, abort-on-property-read/write, abort-current-script, json-prune,
json-prune-fetch/xhr-response, json-edit (uBO's legacy JSONPath), no-setTimeout-if, no-fetch-if, no-xhr-if,
set-cookie, remove-attr, href-sanitizer, set-attr, m3u-prune, xml-prune, google-ima (a stand-in video-ad SDK that
answers every ad request with "no ads"), the anti-adblock ones trusted-suppress-native-method,
trusted-override-element-method, trusted-create-html and prevent-innerHTML, and more, with their usual aliases).
On Firefox, regex filters may use lookahead, `@@…$redirect-rule` exceptions turn surrogates off, and hosts
hidden behind a DNS alias (CNAME cloaking, `metrics.site.com` → a tracker) are checked under their real name
(`@@…$cname` exempts a host). `v2:` JSONPath and `##^responseheader()` are skipped. On Chromium, `$redirect-rule`, `$urlskip`, HTML filtering
and `$domain=site.*` network filters are skipped (declarativeNetRequest can't express them), `$removeparam`
takes plain parameter names only, a value-specific `@@…$csp=` exception lifts all of that page's `$csp`
policies, and regex filters Chromium's engine refuses are left out (or, where the filter is tied to sites,
kept with long repeats such as `{30,}` loosened to `+`).

As in uBlock Origin, filters that rewrite what a page receives or runs are accepted only from uBlock
Origin's own lists (uBlock filters, Quick fixes, Unbreak, Privacy), never from other lists, custom lists
or My filters: the `trusted-*` scriptlets, `replace-node-text`, and `$replace=` (Firefox only, it rewrites
response bodies). These are what keep video ads off YouTube.

Scriptlets run in the page at `document_start`. The lists' scriptlets are registered ahead of time for the
sites they name (Firefox: `contentScripts.register`; Chromium: per-list scripts built with the extension).
On Chromium, scriptlets in your own filters and custom lists arrive by message, so they can run after a
page's first scripts.

## Privacy

PrivaBlock has no servers and collects nothing. Settings, statistics and the logger stay in your browser.
The only network requests it makes are downloads of the filter lists you enabled, sent straight to their
publishers (on Chromium only for your custom lists). See [PRIVACY.md](PRIVACY.md).

What changed in each version: [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Build

Needs Node.js 22 or newer. No dependencies.

```bash
npm test                    # unit tests: parsing, matching, Public Suffix List, rule conversion
npm run build               # dist/firefox and dist/chromium (+ zips when `zip` is installed)
node tools/build.mjs --offline chromium    # rebuild from the lists already downloaded to .cache/
node tests/browser/firefox-smoke.mjs       # real Firefox (headless): blocking, hiding, site switch
node tests/browser/chromium-smoke.mjs --browser chromium   # same in a Chromium browser
node tests/browser/realworld.mjs           # real sites, headless: no blocker vs PrivaBlock vs uBlock Origin
```

```
src/core/       filter parsing, matching, Public Suffix List, DNR conversion (no browser APIs)
src/firefox/    Firefox background (MV2) and manifest
src/chromium/   Chromium service worker (MV3) and manifest
src/content/    element hiding, procedural filters, scriptlets (page world), element picker
src/ui/         popup, settings, logger
src/_locales/   en, tr
```

## Türkçe

Türkçe tanıtım ve indirme sayfası: [tnfx1.github.io/tr.html](https://tnfx1.github.io/tr.html#block)

PrivaBlock, Firefox ve Chromium tabanlı tarayıcılarda (Chrome, Brave, Edge, Helium…) reklamları ve
izleyicileri engeller. Hesap, sunucu ve analitik yoktur; ayarlar ve istatistikler tarayıcınızda kalır.

- uBlock, EasyList, EasyPrivacy, HaGeZi ve AdGuard listeleri; Hafif, Dengeli ve Sıkı profiller
- Tarayıcı Türkçeyse AdGuard Türkçe listesi ve Türk sitelerindeki KVKK/çerez uyarılarını gizleyen PrivaBlock – Türkiye
  listesi kendiliğinden açık; PrivaBlock'un kendi *Düzeltmeler* listesi
  diğer listelerin bozduğu ya da kaçırdığı siteleri onarır (Kanal D ve atv canlı yayın, film ve dizi siteleri)
- Sayfadaki boş reklam kutularını gizleme (YouTube dahil), listelerdeki gelişmiş (procedural) kurallar
- Reklam engelleyici uyarılarını, açılır pencereleri ve çerez bildirimlerini sayfanın içinde etkisiz
  bırakan scriptlet kuralları (`+js()`); video oynatıcılardaki reklam isteklerine "reklam yok" diyen `google-ima`
- Firefox'ta varsayılan listeler eklentinin içinde gelir: yeni kurulumda ilk sayfadan, internet olmasa bile engeller
- Link temizleme: `utm_*`, `fbclid`, YouTube'un `si`, Instagram'ın `igsh` gibi izleme parametreleri sayfa
  açılmadan silinir; bir linke sağ tıklayıp *Temiz linki kopyala* ile temiz halini kopyalayabilirsiniz.
  Firefox'ta e-posta tıklama izleyicileri gibi yönlendirme linkleri doğrudan gerçek adrese gider
- Öğe seçici: sayfada istediğiniz yere tıklayıp gizleyin (açılır pencere veya <kbd>Alt+Shift+H</kbd>)
- Ayarları, listeleri ve filtreleri dosyaya yedekleme ve geri yükleme
- Kendi kurallarınız ve URL ile eklenen özel listeler
- Sade dilde gizlilik raporu: açılır pencere, bu sayfada izleyicileri engellenen şirketleri sayar
  ("6 şirket: Google, Meta, Yandex +3"); *Ayarlar > Rapor* son 7 günde en çok kimin, hangi sitelerde
  denediğini gösterir. Tarayıcınızda kalır, kapatılabilir
- Engellenen istek sayısı araç çubuğu simgesinde ve açılır pencerede; her engellenen istek için bir diken
- Açılır penceredeki anahtarla site bazında kapatma
- Firefox'ta isteğe bağlı parmak izi koruması (varsayılan olarak kapalı)
- Neyin engellendiğini gösteren kayıt defteri
- Türkçe ve İngilizce arayüz, sisteme uyan açık/koyu tema

Firefox (masaüstü ve Android) için: [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/privablock/). Chromium tabanlı
tarayıcılar için yukarıdaki [Install](#install) tablosuna bakın.

## License

[MPL-2.0](LICENSE). The bundled IBM Plex Sans font is under the SIL Open Font License
([src/ui/fonts/LICENSE-OFL.txt](src/ui/fonts/LICENSE-OFL.txt)). Filter lists belong to their authors and
keep their own licenses. Company data for the privacy report: AdGuard
[companiesdb](https://github.com/AdguardTeam/companiesdb) (CC BY-SA 4.0), in `src/core/companies-data.js`
(`npm run update-companies`).
