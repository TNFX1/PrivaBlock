<div align="center">

<img src="src/icons/icon.svg" width="120" alt="PrivaBlock">

# PrivaBlock

**Blocks ads and trackers in Firefox and Chromium browsers. No account, no analytics.**

[![Build](https://github.com/TNFX1/PrivaBlock/actions/workflows/build.yml/badge.svg)](https://github.com/TNFX1/PrivaBlock/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/license-MPL--2.0-2f5bea)](LICENSE)
[![Website](https://img.shields.io/badge/website-tnfx1.github.io-2f5bea)](https://tnfx1.github.io/#block)

[![Firefox Add-ons](https://img.shields.io/amo/v/privablock?label=Firefox%20Add-ons&color=2f5bea)](https://addons.mozilla.org/firefox/addon/privablock/)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-install-2f5bea)](https://chromewebstore.google.com/detail/privablock/bphhhdflmnbnjefjdhmicpcbgigiolhf)

[Install](#install) · [What it does](#what-it-does) · [How it works](#how-it-works) · [Privacy](#privacy) · [Build](#build) · [Türkçe](#türkçe)

Part of the [PrivaApps](https://tnfx1.github.io) family with [PrivaVault](https://github.com/TNFX1/PrivaVault) and [PrivaClean](https://github.com/TNFX1/PrivaClean).

<img src="docs/images/readme-blocks.webp" width="100%" alt="Blocks ads and trackers on every page: the PrivaBlock popup on a news page with 46 requests blocked, about 690 kB not downloaded, grade E and the six companies blocked">

</div>

## Install

| Browser | |
| --- | --- |
| **Firefox** (desktop and Android) | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/privablock/) |
| **Chrome, Brave, Edge, Vivaldi, Opera, Helium…** | [Chrome Web Store](https://chromewebstore.google.com/detail/privablock/bphhhdflmnbnjefjdhmicpcbgigiolhf) |

The stores update PrivaBlock by themselves. Each version is also on [Releases](https://github.com/TNFX1/PrivaBlock/releases)
as a zip, for loading by hand (`chrome://extensions` → *Developer mode* → *Load unpacked*).

## What it does

### Blocks
- **Ads and trackers**, with well-known filter lists: uBlock filters, EasyList, EasyPrivacy, HaGeZi, AdGuard and
  the Adblock Warning Removal List. Three profiles (Light, Balanced, Strict), or pick lists one by one.
- **Turkish sites**: with the browser in Turkish, AdGuard – Turkish and PrivaBlock – Türkiye (KVKK and cookie
  notices) are on by default. PrivaBlock's own *Fixes* list repairs what other lists break or miss.
- **Leftover ad boxes, sticky bars and YouTube ad slots**, without holes in the page: on YouTube's home the ads
  are taken out of the page's data, so the grid fills with videos.
- **"Turn off your ad blocker" walls**, pop-up ad tabs, and video-player ads (a stand-in ad SDK answers "no ads").
- **Whole sites the lists block**: you get a PrivaBlock page saying so, with *Go back* and *Open it anyway*.
- **Trackers hidden under a site's own name** (`metrics.site.com` that is really a tracker; Firefox).

<img src="docs/images/readme-before-after.webp" width="100%" alt="The same news page without PrivaBlock, with three ad boxes and a cookie banner, and with PrivaBlock, clean">

<img src="docs/images/readme-blocked-site.webp" width="100%" alt="The page shown instead of a site a filter list blocks whole: a hedgehog with a blue stop badge, the address, what you can do, and Go back and Open it anyway buttons">

### Protects your privacy
- **Rejects cookie banners**: where a site uses a known consent tool (OneTrust, Cookiebot, Didomi,
  Usercentrics, Quantcast and others), PrivaBlock presses its *Reject all* for you. Can be turned off.
- **Global Privacy Control**: every site is told you don't want your data sold or shared.
- **Clean links**: `utm_*`, `fbclid`, YouTube's `si`, Instagram's `igsh` and other tracking parameters are removed
  before a page loads; right-click a link for *Copy clean link*. Redirect links (mail click trackers, affiliate
  hops) go straight to the real address.
- **Warns about fake sites**: an address made to pass for a bank, a state service or a big shop
  (`paypa1.com`, look-alike letters from other alphabets, `garantibbva-giris.com`, `paypal.com.secure-login.xyz`)
  is stopped before it opens. Add your own bank or work sign-in under *My protected sites* to guard them too.
  On a page without https, a password field gets a warning; a program downloaded from a suspected fake site asks first.
  Can be turned off.
- **AMP links open the real page**: Google's AMP copies (`google.com/amp/…`, `cdn.ampproject.org`) and AMP versions
  on a publisher's own site go to the normal article, so Google doesn't see what you read.
- **Privacy report in plain words**: the popup names the companies blocked on the page ("6 companies: Google,
  Meta, Yandex +3") with a tracking grade from A to F, from how many companies tried and how many requests they made; *Settings > Report* shows the
  last 7 days. It stays in your browser.
- **Optional fingerprinting protection** (off by default): Firefox's own *resist fingerprinting*; on Chromium,
  canvas and audio read-backs get a faint change that differs on every site.

<img src="docs/images/readme-fake-site.webp" width="100%" alt="The fake-site warning for paypal.com.secure-login.xyz: a hedgehog with a red exclamation badge, This may be a fake site, the address, what you can do, and a Go back button">

### Puts you in control
- **Something broken on this site?** One button turns protection off there and reloads; then keep it off,
  turn it back on, or report the site.
- **Per-site switches**: block JavaScript, web fonts, or video and audio on one site.
- **Element picker** (<kbd>Alt+Shift+H</kbd>) hides a part of a page for good; **Remove an element now** takes it
  away until you reload.
- **Your own rules** in Adblock syntax, and any public filter list by its address.
- **Backup** of settings, lists and filters to a file.

### Shows what it did
- A count on the toolbar icon; in the popup the page's total, a row of quills (one per blocked request) and an
  estimate of the data not downloaded.
- A **logger** with every blocked request and the list that blocked it.

<img src="docs/images/readme-grade.webp" width="100%" alt="Grade E in the popup: 6 tracking companies made 46 requests, all blocked; Google 17, Meta Platforms 9, Microsoft 7, Amazon 6, Criteo 4, Taboola 3">

English and Turkish; light and dark theme follow your system.

## Uninstall

| Browser | How |
| --- | --- |
| Firefox (desktop) | `about:addons` → PrivaBlock → **⋯ → Remove** |
| Firefox (Android) | Menu → **Extensions** → PrivaBlock → **Remove** |
| Chrome, Brave, Edge, Vivaldi, Opera, Helium… | `chrome://extensions` → PrivaBlock → **Remove** |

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
| Fingerprinting protection | Optional: turns on Firefox's own *resist fingerprinting* (off by default) | Optional: canvas and audio read-backs get a per-site change (off by default) |

<details>
<summary>Supported filter syntax</summary>

network filters (`||example.com^`, `$third-party`, `$domain=`, resource types,
`$important`, `@@` exceptions, `$popup`, `$redirect` / `$redirect-rule` to PrivaBlock's own stand-in
resources (including a Google IMA stand-in for video players), `$badfilter`, `$generichide` / `$elemhide`,
`$removeparam`, `$urlskip`, `$denyallow`, `$method`, `$all`, `$csp`, regex filters `/…/`, page-wide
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
(`@@…$cname` exempts a host). `v2:` JSONPath and `##^responseheader()` are skipped. On Chromium, `$redirect-rule`, HTML filtering
and `$domain=site.*` network filters are skipped (declarativeNetRequest can't express them), `$removeparam`
takes plain parameter names only, a value-specific `@@…$csp=` exception lifts all of that page's `$csp`
policies, and regex filters Chromium's engine refuses are left out (or, where the filter is tied to sites,
kept with long repeats such as `{30,}` loosened to `+`).

</details>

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

Türkçe tanıtım sayfası: [tnfx1.github.io/tr.html](https://tnfx1.github.io/tr.html#block)

PrivaBlock, Firefox ve Chromium tabanlı tarayıcılarda (Chrome, Brave, Edge, Opera, Helium…) reklamları ve
izleyicileri engeller. Hesap, sunucu ve analitik yoktur; ayarlar ve istatistikler tarayıcınızda kalır.

**Kurulum:** Firefox için [Firefox Eklentileri](https://addons.mozilla.org/firefox/addon/privablock/),
Chrome, Brave, Edge ve diğerleri için [Chrome Web Store](https://chromewebstore.google.com/detail/privablock/bphhhdflmnbnjefjdhmicpcbgigiolhf).

<img src="docs/images/readme-tr-blocks.webp" width="100%" alt="Her sayfada reklamları ve izleyicileri engeller: haber sayfasında PrivaBlock penceresi, 46 istek engellendi, yaklaşık 690 kB indirilmedi, E notu ve engellenen altı şirket">

**Engeller**
- Reklam ve izleyicileri; uBlock, EasyList, EasyPrivacy, HaGeZi ve AdGuard listeleriyle. Hafif, Dengeli ve Sıkı profiller
- Tarayıcı Türkçeyse AdGuard Türkçe ve Türk sitelerindeki KVKK/çerez uyarılarını gizleyen PrivaBlock – Türkiye
  listesi kendiliğinden açık; kendi *Düzeltmeler* listesi diğer listelerin bozduğu siteleri onarır
- Boş reklam kutularını ve YouTube reklam alanlarını, sayfada boşluk bırakmadan
- "Reklam engelleyiciyi kapat" uyarılarını, açılır reklam sekmelerini ve video oynatıcı reklamlarını
- Listelerin tamamen engellediği sitelerde, *Geri dön* ve *Yine de aç* seçenekli bir uyarı sayfası gösterir
- Sitenin kendi alt alanına gizlenmiş izleyicileri (Firefox)

<img src="docs/images/readme-tr-before-after.webp" width="100%" alt="Aynı haber sayfası: PrivaBlock olmadan üç reklam kutusu ve çerez penceresiyle, PrivaBlock ile temiz">

<img src="docs/images/readme-tr-blocked-site.webp" width="100%" alt="Filtre listesinin tamamen engellediği site yerine açılan sayfa: mavi dur rozetli kirpi, adres, yapabilecekleriniz, Geri dön ve Yine de aç düğmeleri">

**Gizliliğinizi korur**
- Çerez pencerelerinde sizin yerinize "Tümünü reddet"e basar (bilinen çerez araçlarında; kapatılabilir)
- Sitelere "verimi satma ve paylaşma" sinyali (Global Privacy Control) gönderir
- Linklerden `utm_*`, `fbclid`, `si`, `igsh` gibi izleme parametrelerini siler; sağ tık → *Temiz linki kopyala*
- AMP linklerini (Google'ın haber kopyaları) sitenin kendi sayfasına yönlendirir, Google ne okuduğunuzu görmez
- Bankaya, e-Devlet'e ya da büyük mağazalara benzetilmiş sahte adresleri (`paypa1.com`, `garantibbva-giris.com`) açılmadan durdurur; *Korunan sitelerim*'e kendi bankanızı ekleyebilirsiniz
- Şifresiz (https olmayan) sayfada parola yazarken uyarır; sahte olduğundan şüphelenilen siteden program indirmeden önce sorar
- Sade dilde gizlilik raporu: bu sayfada hangi şirketlerin engellendiği ve A'dan F'ye izleme notu (şirket sayısı ve istek sayısına göre), son 7 günde kimin en çok denediği
- İsteğe bağlı parmak izi koruması (Firefox'un kendi koruması; Chrome'da tuval ve ses okumalarına her sitede farklı küçük değişiklik)

<img src="docs/images/readme-tr-fake-site.webp" width="100%" alt="garantibbva-giris.com için sahte site uyarısı: kırmızı ünlem rozetli kirpi, Bu site sahte olabilir başlığı, adres, yapabilecekleriniz ve Geri dön düğmesi">

<img src="docs/images/readme-tr-grade.webp" width="100%" alt="Pencerede E notu: 6 izleyici şirket 46 istek yaptı, hepsi engellendi; Google 17, Meta Platforms 9, Microsoft 7, Amazon 6, Criteo 4, Taboola 3">

**Kontrol sizde**
- "Bu sitede bir şey mi bozuk?" düğmesi: korumayı o sitede kapatıp sayfayı yeniler, düzeldiyse öyle bırakırsınız
- Site bazında JavaScript, yazı tipi, video ve ses engelleme anahtarları
- Öğe seçici (<kbd>Alt+Shift+H</kbd>) ve "Bir öğeyi hemen sil"
- Kendi kurallarınız, adresle eklenen listeler, ayarları dosyaya yedekleme
- Engellenen istek sayısı, indirilmeyen veri tahmini ve neyin engellendiğini gösteren kayıt defteri

Türkçe ve İngilizce arayüz, sisteme uyan açık/koyu tema.

## License

[MPL-2.0](LICENSE). The bundled IBM Plex Sans font is under the SIL Open Font License
([src/ui/fonts/LICENSE-OFL.txt](src/ui/fonts/LICENSE-OFL.txt)). Filter lists belong to their authors and
keep their own licenses. Company data for the privacy report: AdGuard
[companiesdb](https://github.com/AdguardTeam/companiesdb) (CC BY-SA 4.0), in `src/core/companies-data.js`
(`npm run update-companies`).
