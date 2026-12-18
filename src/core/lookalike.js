// Fake-site warning: an address made to pass for a bank, a state service or a big shop (paypa1.com,
// аpple.com in Cyrillic, garantibbva-giris.com, paypal.com.secure-login.xyz) is stopped before it loads.
import { siteOf } from "./psl.js";
import { companyOf } from "./report.js";

import { BRANDS, WORDS } from "./brands.js";

// Letters that look alike, folded to one form (Cyrillic, Greek, Turkish, digits, rn → m).
const FOLD = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "l", "ј": "j", "ѕ": "s", "ԁ": "d", "ɡ": "g", "ո": "n", "ս": "u", "ӏ": "l",
  "ο": "o", "α": "a", "ν": "v", "ι": "l", "ı": "l", "ş": "s", "ğ": "g", "ç": "c", "ö": "o", "ü": "u", "0": "o", "1": "l", "i": "l", "|": "l", "5": "s", "-": "" };
const fold = (s) => [...s].map((c) => FOLD[c] ?? c).join("").replace(/rn/g, "m").replace(/vv/g, "w");
const FOLDED = new Map(BRANDS.map((b) => [fold(b), b]));

// The user's own protected sites (Settings > Protection): their first label works like a brand; the warning names the site.
function ownBrands(sites) {
  const own = new Map();
  for (const site of sites) {
    const label = siteOf(site).split(".")[0];
    if (label.length >= 4 && !BRANDS.includes(label)) own.set(label, siteOf(site));
  }
  return own;
}

/** Punycode label (without "xn--") to Unicode (RFC 3492). */
function punyDecode(input) {
  const out = [];
  let i = 0, n = 128, bias = 72;
  const at = input.lastIndexOf("-");
  for (let j = 0; j < Math.max(at, 0); j++) out.push(input.charCodeAt(j));
  for (let k = at > 0 ? at + 1 : 0; k < input.length;) {
    const old = i;
    for (let w = 1, t = 36; ; t += 36) {
      const c = input.charCodeAt(k++);
      const digit = c - 48 < 10 ? c - 22 : c - 97 < 26 ? c - 97 : 36;
      if (digit >= 36 || k > input.length) return "";
      i += digit * w;
      const th = t <= bias ? 1 : t >= bias + 26 ? 26 : t - bias;
      if (digit < th) break;
      w *= 36 - th;
    }
    let delta = old === 0 ? Math.floor((i - old) / 700) : (i - old) >> 1;
    delta += Math.floor(delta / (out.length + 1));
    let kk = 0;
    for (; delta > 455; kk += 36) delta = Math.floor(delta / 35);
    bias = Math.floor(kk + (36 * delta) / (delta + 38));
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}
const unicode = (label) => (label.startsWith("xn--") ? punyDecode(label.slice(4)) : label);

/** True when `a` becomes `b` by one added, dropped, changed or swapped letter. */
function oneEdit(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** The brand `host` pretends to be — unless the company list says the brand owns it (google-analytics.com). */
export function lookalikeOf(host, protectedSites = []) {
  const own = ownBrands(protectedSites);
  if (own.size) {
    const label = lookalike(host, [...own.keys()], new Map([...own.keys()].map((b) => [fold(b), b])));
    if (own.has(label)) return own.get(label);
  }
  const brand = lookalike(host);
  const owner = brand ? companyOf(`${brand}.com`) : -1;
  return brand && !(owner >= 0 && companyOf(host) === owner) ? brand : "";
}

/** The brand `host` pretends to be (e.g. "paypal"), or "" when it looks like none. */
function lookalike(host, brands = BRANDS, foldedBrands = FOLDED) {
  host = String(host || "").toLowerCase().replace(/\.$/, "");
  const site = siteOf(host);
  if (!site || !site.includes(".")) return "";
  const label = unicode(site.split(".")[0]);
  if (brands.includes(label)) return "";
  // paypa1, аpple, arnazon, pay-pal
  const folded = foldedBrands.get(fold(label));
  if (folded) return folded;
  // garantibbva-giris, giris-akbank
  const parts = label.split("-");
  if (parts.length > 1) {
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j <= parts.length; j++) { // e-devlet-giris: "e" + "devlet"
      const part = parts.slice(i, j).join("");
      if (brands.includes(part) && !WORDS.has(part)) return part;
    }
  }
  // one typo in a long name: trendyoll, hepsibruada, sahibindn (same first letter, 8 letters or more)
  for (const brand of brands) if (brand.length >= 8 && !WORDS.has(brand) && label[0] === brand[0] && oneEdit(label, brand)) return brand;
  // paypal.com.secure-login.xyz: a brand's address put in front of another site
  const sub = host.slice(0, host.length - site.length).split(".");
  for (let i = 0; i + 1 < sub.length; i++) if (brands.includes(unicode(sub[i])) && /^(com|net|org|gov|tr)$/.test(sub[i + 1])) return sub[i];
  return "";
}
