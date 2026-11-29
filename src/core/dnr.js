// Convert parsed filter lists to Chromium declarativeNetRequest rules (MV3).
import { redirectFile } from "./redirects.js";
// Used at build time for the bundled lists and at run time for user filters / custom lists.

const TYPE_MAP = {
  script: "script", image: "image", stylesheet: "stylesheet", font: "font", media: "media",
  object: "object", xmlhttprequest: "xmlhttprequest", subdocument: "sub_frame", document: "main_frame",
  websocket: "websocket", ping: "ping", csp_report: "csp_report", other: "other",
};
// A $redirect= filter beats a plain block on the same request; an exception beats both.
export const PRIORITY = { block: 1, redirect: 2, allow: 3, important: 4, siteDisabled: 100 };
const DOMAINS_PER_RULE = 1000;

/** Punycode a domain the way URLs carry it; null if it isn't a valid host. */
function asciiDomain(domain) {
  try {
    const host = new URL(`http://${domain}`).hostname;
    return /^[a-z0-9.-]+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

function asciiDomains(list) {
  const out = [];
  for (const d of list) {
    const a = asciiDomain(d);
    if (!a) return null;
    out.push(a);
  }
  return out;
}

/** One network filter → a DNR rule (without id), or null when it can't be expressed. */
export function filterToRule(f) {
  // $redirect= (not -rule: DNR can't tell "blocked anyway") to a surrogate PrivaBlock has; otherwise a block.
  const file = !f.exception && f.redirect && !f.redirect.rule ? redirectFile(f.redirect.resource) : "";
  const condition = {};
  if (f.requestDomain && f.pattern === `||${f.requestDomain}^`) {
    const d = asciiDomain(f.requestDomain);
    if (!d) return null;
    condition.requestDomains = [d];
  } else if (f.pattern !== "*") { // "*" ($denyallow filters): no urlFilter = every address
    if (!/^[\x20-\x7e]+$/.test(f.pattern) || f.pattern.startsWith("||*")) return null;
    condition.urlFilter = f.pattern;
  }
  if (f.matchCase) condition.isUrlFilterCaseSensitive = true;
  if (f.types.length) {
    condition.resourceTypes = [...new Set(f.types.map((t) => TYPE_MAP[t]))];
  } else if (f.excludedTypes.length) {
    // An explicit exclusion list replaces DNR's default exclusion of main_frame: keep it excluded.
    condition.excludedResourceTypes = [...new Set([...f.excludedTypes.map((t) => TYPE_MAP[t]), "main_frame"])];
  }
  if (f.party) condition.domainType = f.party === "third" ? "thirdParty" : "firstParty";
  if (f.pageDomains) {
    const inc = asciiDomains(f.pageDomains.include);
    const exc = asciiDomains(f.pageDomains.exclude);
    if (!inc || !exc) return null;
    if (inc.length) condition.initiatorDomains = inc;
    if (exc.length) condition.excludedInitiatorDomains = exc;
  }
  if (f.to) {
    // `||a.com^$to=b.com` would need AND semantics DNR can't express in requestDomains.
    if (condition.requestDomains) return null;
    const inc = asciiDomains(f.to.include);
    const exc = asciiDomains(f.to.exclude);
    if (!inc || !exc) return null;
    if (inc.length) condition.requestDomains = [...(condition.requestDomains || []), ...inc];
    if (exc.length) condition.excludedRequestDomains = exc;
  }
  if (f.denyallow) {
    const exc = asciiDomains(f.denyallow);
    if (!exc || condition.requestDomains) return null;
    condition.excludedRequestDomains = [...(condition.excludedRequestDomains || []), ...exc];
  }
  if (f.method?.include.length) condition.requestMethods = f.method.include;
  if (f.method?.exclude.length) condition.excludedRequestMethods = f.method.exclude;
  if (!Object.keys(condition).some((k) => ["urlFilter", "requestDomains", "initiatorDomains", "resourceTypes"].includes(k))) return null; // too broad
  const allow = f.exception;
  return {
    priority: allow ? PRIORITY.allow : f.important ? PRIORITY.important : file ? PRIORITY.redirect : PRIORITY.block,
    action: allow ? { type: "allow" } : file ? { type: "redirect", redirect: { extensionPath: `/redirects/${file}` } } : { type: "block" },
    condition,
  };
}

/**
 * Parsed list → { rules, skipped }. Plain blocked domains are batched into `requestDomains`
 * rules (DOMAINS_PER_RULE each), which keeps domain-heavy lists far below Chromium's rule limits.
 * Ids start at `firstId`.
 */
export function listToRules(parsed, firstId = 1) {
  const rules = [];
  let skipped = 0;
  // Domain-only rules (`||a.com^…`) that differ only in their domain are merged: the key is the
  // rule without its single requestDomain. Lists like AdGuard Tracking Protection are mostly these.
  const byShape = new Map();
  const merge = (rule) => {
    const { requestDomains: [domain], ...rest } = rule.condition;
    const key = JSON.stringify([rule.priority, rule.action, rest]);
    if (!byShape.has(key)) byShape.set(key, { rule: { ...rule, condition: rest }, domains: new Set() });
    byShape.get(key).domains.add(domain);
  };
  for (const h of parsed.hosts) {
    const a = asciiDomain(h);
    if (a) merge({ priority: PRIORITY.block, action: { type: "block" }, condition: { requestDomains: [a] } });
    else skipped++;
  }
  const single = [];
  for (const f of [...parsed.network, ...parsed.exceptions]) {
    const rule = filterToRule(f);
    if (!rule) skipped++;
    else if (rule.condition.requestDomains?.length === 1 && !rule.condition.urlFilter && !rule.condition.excludedRequestDomains) merge(rule);
    else single.push(rule);
  }
  let id = firstId;
  for (const { rule, domains } of byShape.values()) {
    const list = [...domains];
    for (let i = 0; i < list.length; i += DOMAINS_PER_RULE) {
      rules.push({ id: id++, ...rule, condition: { requestDomains: list.slice(i, i + DOMAINS_PER_RULE), ...rule.condition } });
    }
  }
  for (const rule of single) rules.push({ id: id++, ...rule });
  return { rules, skipped };
}

/** Rule that turns PrivaBlock off for a whole site (every request made by its pages). */
export function siteDisabledRule(id, site) {
  return {
    id,
    priority: PRIORITY.siteDisabled,
    action: { type: "allowAllRequests" },
    condition: { requestDomains: [site], resourceTypes: ["main_frame", "sub_frame"] },
  };
}

// Typeless $removeparam filters clean page and frame addresses (where tracking parameters live).
const PARAM_TYPES = ["main_frame", "sub_frame"];

/** "a.b.com" → ["a.b.com", "b.com", "com"] */
const selfAndParents = (d) => d.split(".").map((_, i, parts) => parts.slice(i).join("."));

/**
 * $removeparam filters → DNR rules that strip query parameters ({ rules, skipped }).
 * Chromium applies only ONE redirect rule to a request, so the rules must not overlap: one rule per
 * site (`||site^$removeparam=x`, with the names of its parent sites and the global names folded in,
 * and its own subsites excluded) and one global rule for every other site. Only plain names convert
 * (DNR has no regex or "all but" removal). Exceptions: `@@$removeparam=x` drops x;
 * `@@||site^$removeparam[=x]` turns x (or everything) off on that site; other exceptions drop their
 * name everywhere rather than risk breaking a page. Priority = block, so a block on the same request
 * still wins and allow rules beat both.
 */
export function removeparamRules(filters, exceptions = [], firstId = 1) {
  let skipped = 0;
  const dropped = new Set();
  const excludedFor = new Map(); // name → Set(site); "" = every name
  const exclude = (name, site) => {
    if (!excludedFor.has(name)) excludedFor.set(name, new Set());
    excludedFor.get(name).add(site);
  };
  for (const e of exceptions) {
    const r = e.removeparam;
    const plain = !e.pageDomains && !e.to && !e.types.length && !e.party;
    const site = plain && e.requestDomain && e.pattern === `||${e.requestDomain}^` ? asciiDomain(e.requestDomain) : "";
    if (r.name && plain && !e.pattern) dropped.add(r.name);
    else if (site && (r.name || r.all)) exclude(r.name || "", site);
    else if (r.name) dropped.add(r.name);
    else skipped++;
  }
  const offAt = (name, site) => selfAndParents(site).some((d) => excludedFor.get(name)?.has(d) || excludedFor.get("")?.has(d));
  const global = new Set();
  const bySite = new Map(); // site → Set(name)
  const complex = new Map(); // condition key → { condition, names }
  for (const f of filters) {
    const name = f.removeparam.name;
    if (!name || !/^[\x21-\x7e]+$/.test(name)) {
      skipped++;
      continue;
    }
    if (dropped.has(name)) continue;
    const simple = !f.pageDomains && !f.to && !f.types.length && !f.party && !f.matchCase;
    if (simple && !f.pattern) {
      global.add(name);
      continue;
    }
    if (simple && f.requestDomain && f.pattern === `||${f.requestDomain}^`) {
      const site = asciiDomain(f.requestDomain);
      if (!site) skipped++;
      else {
        if (!bySite.has(site)) bySite.set(site, new Set());
        bySite.get(site).add(name);
      }
      continue;
    }
    const base = filterToRule({ ...f, pattern: f.pattern || "*", exception: false, redirect: null, important: false });
    if (!base) {
      skipped++;
      continue;
    }
    const condition = base.condition;
    if (condition.urlFilter === "*") delete condition.urlFilter;
    if (!f.types.length) {
      delete condition.excludedResourceTypes;
      condition.resourceTypes = PARAM_TYPES;
      // For a page address, domain= names the page itself (as the engine reads it), not who opened it.
      if (condition.initiatorDomains && !condition.requestDomains) {
        condition.requestDomains = condition.initiatorDomains;
        delete condition.initiatorDomains;
      }
      if (condition.excludedInitiatorDomains) {
        condition.excludedRequestDomains = [...(condition.excludedRequestDomains || []), ...condition.excludedInitiatorDomains];
        delete condition.excludedInitiatorDomains;
      }
    }
    // `$removeparam=x,domain=a.com|b.com` is a site rule for each site.
    if (!f.types.length && Object.keys(condition).every((k) => k === "requestDomains" || k === "resourceTypes")) {
      for (const site of condition.requestDomains) {
        if (!bySite.has(site)) bySite.set(site, new Set());
        bySite.get(site).add(name);
      }
      continue;
    }
    const excluded = [...new Set([...(condition.excludedRequestDomains || []), ...(excludedFor.get(name) || []), ...(excludedFor.get("") || [])])];
    if (excluded.length) condition.excludedRequestDomains = excluded.sort();
    const key = JSON.stringify(condition);
    if (!complex.has(key)) complex.set(key, { condition, names: new Set() });
    complex.get(key).names.add(name);
  }
  // Sites where a global name is switched off need their own rule too.
  for (const [name, sites] of excludedFor) {
    if (name && global.has(name)) for (const site of sites) if (!bySite.has(site)) bySite.set(site, new Set());
  }
  const allOff = [...(excludedFor.get("") || [])];
  const rule = (names, condition) => ({
    priority: PRIORITY.block,
    action: { type: "redirect", redirect: { transform: { queryTransform: { removeParams: [...names].sort() } } } },
    condition: { ...condition, resourceTypes: condition.resourceTypes || PARAM_TYPES },
  });
  const out = [];
  const sites = [...bySite.keys()].sort();
  for (const site of sites) {
    if (allOff.some((d) => site === d || site.endsWith(`.${d}`))) continue;
    const names = new Set();
    for (const d of selfAndParents(site)) for (const n of bySite.get(d) || []) names.add(n);
    for (const n of global) names.add(n);
    for (const n of [...names]) if (offAt(n, site)) names.delete(n);
    const below = [...sites, ...allOff].filter((d) => d.endsWith(`.${site}`));
    if (names.size) out.push(rule(names, { requestDomains: [site], ...(below.length ? { excludedRequestDomains: below } : {}) }));
  }
  if (global.size) {
    const elsewhere = [...new Set([...sites, ...allOff])].sort();
    out.push(rule(global, elsewhere.length ? { excludedRequestDomains: elsewhere } : {}));
  }
  // shortcut: rules with a path, type or opener condition can still overlap a site rule (Chromium then
  // picks one); they carry the global names that are never switched off to lose little. Upgrade if
  // such overlaps show up in practice.
  const safeGlobal = [...global].filter((n) => !excludedFor.has(n));
  for (const { condition, names } of complex.values()) {
    const pages = PARAM_TYPES.some((t) => condition.resourceTypes.includes(t));
    out.push(rule(new Set([...names, ...(pages ? safeGlobal : [])]), condition));
  }
  return { rules: out.map((r, i) => ({ id: firstId + i, ...r })), skipped };
}
