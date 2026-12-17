// Filter list catalogue and protection profiles (shared by both browsers and the build).
// trusted: uBlock Origin's own lists. As in uBO, only they may use filters that change what a page
// receives or runs (trusted-* scriptlets, replace-node-text, $replace=); never custom lists or My filters.
export const LISTS = {
  ublock: { trusted: true, group: "core", name: "uBlock filters – Ads", url: "https://ublockorigin.github.io/uAssets/filters/filters.txt" },
  ublockQuick: { trusted: true, group: "core", name: "uBlock filters – Quick fixes", url: "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt" },
  ublockUnbreak: { trusted: true, group: "compatibility", name: "uBlock filters – Unbreak", url: "https://ublockorigin.github.io/uAssets/filters/unbreak.txt" },
  easylist: { group: "ads", name: "EasyList", url: "https://ublockorigin.github.io/uAssets/thirdparties/easylist.txt" },
  adguard: { group: "ads", name: "AdGuard – Ads", url: "https://filters.adtidy.org/extension/ublock/filters/2.txt" },
  hagezi: { group: "adsPrivacy", name: "HaGeZi Multi PRO", url: "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/pro.txt" },
  hageziPlus: { group: "adsPrivacy", name: "HaGeZi Multi PRO++", url: "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/pro.plus.txt" },
  easyprivacy: { group: "privacy", name: "EasyPrivacy", url: "https://ublockorigin.github.io/uAssets/thirdparties/easyprivacy.txt" },
  ublockPrivacy: { trusted: true, group: "privacy", name: "uBlock filters – Privacy", url: "https://ublockorigin.github.io/uAssets/filters/privacy.txt" },
  adguardUrlTracking: { group: "privacy", name: "AdGuard – URL Tracking", url: "https://filters.adtidy.org/extension/ublock/filters/17.txt" },
  adguardPrivacy: { group: "privacy", name: "AdGuard – Tracking Protection", url: "https://filters.adtidy.org/extension/ublock/filters/3.txt" },
  easyAnnoyances: { group: "annoyances", name: "EasyList – Annoyances", url: "https://ublockorigin.github.io/uAssets/thirdparties/easylist-annoyances.txt" },
  easyCookie: { group: "annoyances", name: "EasyList – Cookie Notices", url: "https://ublockorigin.github.io/uAssets/thirdparties/easylist-cookies.txt" },
  antiAdblock: { group: "annoyances", name: "Adblock Warning Removal List", url: "https://easylist-downloads.adblockplus.org/antiadblockfilters.txt" },
  // Regional lists: on by default when the browser's UI language matches `lang` (as uBO does).
  adguardTurkish: { group: "regional", lang: "tr", name: "AdGuard – Turkish", url: "https://filters.adtidy.org/extension/ublock/filters/13.txt" },
  // PrivaBlock's own notes for Turkish sites (KVKK/cookie notices the other lists miss); shipped inside the extension.
  privablockTurkiye: { group: "regional", lang: "tr", name: "PrivaBlock – Türkiye", url: "/lists/turkiye.txt" },
  // PrivaBlock's own small fixes for what the other lists break or miss; shipped inside the extension.
  privablockFixes: { group: "compatibility", name: "PrivaBlock – Fixes", url: "/lists/fixes.txt" },
};

export const GROUPS = ["core", "ads", "adsPrivacy", "privacy", "regional", "compatibility", "annoyances"];

const BASE = ["ublock", "ublockQuick", "ublockUnbreak", "easylist", "easyprivacy", "adguardUrlTracking", "privablockFixes"];
export const PROFILES = {
  light: BASE,
  balanced: [...BASE, "hagezi", "ublockPrivacy", "antiAdblock"],
  strict: [...BASE, "hagezi", "hageziPlus", "ublockPrivacy", "adguard", "adguardPrivacy", "easyAnnoyances", "easyCookie", "antiAdblock"],
};
export const DEFAULT_PROFILE = "balanced";

/** The browser's UI language ("tr", "en"…); "" outside an extension (build, tests). */
export function uiLanguage() {
  try {
    return (globalThis.chrome?.i18n?.getUILanguage?.() || "").slice(0, 2).toLowerCase();
  } catch {
    return "";
  }
}

/** True once more lists are on than Strict turns on (regional lists don't count: the browser language adds them). */
export function tooManyLists(enabled) {
  return enabled.filter((id) => LISTS[id]?.group !== "regional").length > PROFILES.strict.length;
}

/** Enabled list ids: the profile, plus regional lists for the UI language; explicit per-list choices win. */
export function enabledLists(profile, overrides = {}, lang = uiLanguage()) {
  const base = new Set(PROFILES[profile] || PROFILES[DEFAULT_PROFILE]);
  for (const [id, list] of Object.entries(LISTS)) if (list.lang && list.lang === lang) base.add(id);
  for (const [id, on] of Object.entries(overrides)) {
    if (!(id in LISTS)) continue;
    if (on) base.add(id);
    else base.delete(id);
  }
  return Object.keys(LISTS).filter((id) => base.has(id));
}
