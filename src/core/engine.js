// Request matching and cosmetic lookup over parsed filter lists (used by the Firefox background,
// and for cosmetic rules on Chromium). Pure JS: no browser APIs, so it is unit-tested in Node.
import { domainMatches, entitiesOf, normalizeHost, sameSite } from "./psl.js";
import { filterRegExp } from "./filters.js";
import { callKey, scriptletData } from "./scriptlets.js";
import { urlSkip } from "./urlskip.js";

const TOKEN = /[a-z0-9%_-]{3,}/g;

/**
 * The longest token a matching URL is guaranteed to contain as a whole URL token: bounded on both
 * sides by a separator or an anchor. (A token next to `*` or an unanchored pattern edge may be just
 * part of a longer URL token, so it can't be used as a lookup key.)
 */
export function patternToken(pattern) {
  let body = pattern.toLowerCase();
  const anchoredStart = body.startsWith("|");
  body = body.replace(/^\|\|?/, "");
  const anchoredEnd = body.endsWith("|");
  if (anchoredEnd) body = body.slice(0, -1);
  let best = "";
  for (const m of body.matchAll(TOKEN)) {
    const end = m.index + m[0].length;
    const before = m.index === 0 ? (anchoredStart ? "" : null) : body[m.index - 1];
    const after = end === body.length ? (anchoredEnd ? "" : null) : body[end];
    if (before === null || after === null || before === "*" || after === "*") continue;
    if (m[0].length > best.length) best = m[0];
  }
  return best;
}

function allowedBy(constraint, host) {
  if (!constraint) return true;
  if (constraint.exclude.some((d) => domainMatches(host, d))) return false;
  return !constraint.include.length || constraint.include.some((d) => domainMatches(host, d));
}

/** Walk "a.b.example.com" → "b.example.com" → "example.com" → "com". */
function* hostAndParents(host) {
  let h = host;
  while (h) {
    yield h;
    const dot = h.indexOf(".");
    if (dot < 0) return;
    h = h.slice(dot + 1);
  }
}

/** The keys host-scoped rules can be stored under for `host`: itself, its parents and its `site.*` forms. */
function hostKeys(host) {
  return [...hostAndParents(host), ...entitiesOf(host)];
}

class FilterIndex {
  constructor() {
    this.byDomain = new Map(); // filters anchored to a domain (||ads.example.com/…)
    this.byToken = new Map(); // other filters, keyed by one token they require
    this.byPage = new Map(); // regex and "*" filters limited to some pages ($domain=), keyed by those pages
    this.unkeyed = []; // filters without a usable token (rare): always checked
  }
  add(filter) {
    filter.regex ??= filterRegExp(filter);
    if (filter.requestDomain) return push(this.byDomain, filter.requestDomain, filter);
    if (filter.regexSource || filter.pattern === "*") {
      const pages = filter.pageDomains?.include || [];
      if (pages.length) for (const d of pages) push(this.byPage, d, filter);
      else this.unkeyed.push(filter);
      return;
    }
    const token = patternToken(filter.pattern);
    if (token) push(this.byToken, token, filter);
    else this.unkeyed.push(filter);
  }
  *candidates(requestHost, url, pageHost = "") {
    for (const h of hostAndParents(requestHost)) yield* this.byDomain.get(h) || [];
    if (pageHost && this.byPage.size) for (const h of hostKeys(pageHost)) yield* this.byPage.get(h) || [];
    const seen = new Set();
    for (const token of url.toLowerCase().match(TOKEN) || []) {
      if (seen.has(token)) continue;
      seen.add(token);
      yield* this.byToken.get(token) || [];
    }
    yield* this.unkeyed;
  }
}

function push(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export class Engine {
  constructor() {
    this.clear();
  }

  clear() {
    this.blocks = new FilterIndex();
    this.exceptions = new FilterIndex();
    this.replacers = new FilterIndex(); // $replace= filters: response bodies to rewrite (Firefox)
    this.blockedHosts = new Map(); // host → source list
    this.cosmeticByHost = new Map(); // host → rules
    this.cosmeticExceptionsByHost = new Map(); // host → Set(selector)
    this.genericCosmeticExceptions = new Set();
    this.genericByToken = new Map(); // ".class" / "#id" → generic rules that start with it (looked up from the page's DOM)
    this.genericHigh = []; // generic rules with no leading class or id: always applied
    this.hideOff = { generic: [], all: [], specific: [] }; // hosts from @@…$generichide / $elemhide / $specifichide
    this.popups = new FilterIndex(); // $popup: new tabs a page opens
    this.popupExceptions = new FilterIndex();
    this.redirectRules = new FilterIndex(); // $redirect-rule: a surrogate for requests something else blocks
    this.redirectExceptions = new FilterIndex(); // @@…$redirect-rule[=name]: no surrogate (that one, or any)
    this.cnameExceptions = new FilterIndex(); // @@…$cname: hosts whose canonical name is not checked
    this.scriptlets = []; // parsed +js rules; looked up per page by the handoff script (see scriptlets.js)
    this.scriptletExceptions = [];
    this.removeparams = new FilterIndex(); // $removeparam: query parameters to strip from addresses
    this.removeparamExceptions = new FilterIndex();
    this.urlskips = new FilterIndex(); // $urlskip: redirect links whose real destination is inside the address
    this.urlskipExceptions = new FilterIndex();
    this.htmlFilters = []; // ##^ rules: elements taken out of a page's HTML (Firefox); few, scanned per page
    this.htmlFilterExceptions = [];
    this.csps = new FilterIndex(); // $csp: Content-Security-Policy headers added to pages and frames
    this.cspExceptions = new FilterIndex();
    this.stats = { network: 0, hosts: 0, cosmetic: 0, scriptlets: 0, unsupported: 0 };
  }

  /** Add one parsed list (output of parseList). */
  add(parsed) {
    for (const f of parsed.network) {
      this.blocks.add(f);
      // As uBO: $redirect= is "block, and answer with this surrogate" whichever filter blocks the request.
      if (f.redirect) this.redirectRules.add(f);
    }
    for (const f of parsed.exceptions) this.exceptions.add(f);
    for (const f of parsed.replacers || []) this.replacers.add(f);
    for (const h of parsed.hosts) if (!this.blockedHosts.has(h)) this.blockedHosts.set(h, parsed.source);
    this.addCosmetic(parsed.cosmetic, parsed.cosmeticExceptions);
    this.addScriptlets(parsed.scriptlets, parsed.scriptletExceptions);
    this.addPopups(parsed.popups, parsed.popupExceptions);
    this.addHideExceptions(parsed.hideExceptions);
    for (const f of parsed.redirectRules || []) this.redirectRules.add(f);
    for (const f of parsed.redirectExceptions || []) this.redirectExceptions.add(f);
    for (const f of parsed.cnameExceptions || []) this.cnameExceptions.add(f);
    this.htmlFilters.push(...(parsed.htmlFilters || []));
    this.htmlFilterExceptions.push(...(parsed.htmlFilterExceptions || []));
    this.addRemoveparams(parsed.removeparams, parsed.removeparamExceptions);
    for (const f of parsed.urlskips || []) this.urlskips.add(f);
    for (const f of parsed.urlskipExceptions || []) this.urlskipExceptions.add(f);
    for (const f of parsed.csps || []) this.csps.add(f);
    for (const f of parsed.cspExceptions || []) this.cspExceptions.add(f);
    this.stats.network += parsed.network.length;
    this.stats.hosts += parsed.hosts.length;
    this.stats.unsupported += parsed.unsupported || 0;
  }

  addCosmetic(rules, exceptions) {
    for (const rule of rules) {
      if (rule.generic) {
        const key = genericKey(rule.selector);
        if (key) push(this.genericByToken, key, rule);
        else this.genericHigh.push(rule);
      }
      for (const h of rule.hosts) push(this.cosmeticByHost, h, rule);
    }
    for (const ex of exceptions) {
      if (!ex.hosts.length) this.genericCosmeticExceptions.add(ex.selector);
      for (const h of ex.hosts) {
        if (!this.cosmeticExceptionsByHost.has(h)) this.cosmeticExceptionsByHost.set(h, new Set());
        this.cosmeticExceptionsByHost.get(h).add(ex.selector);
      }
    }
    this.stats.cosmetic += rules.length;
  }

  addPopups(rules = [], exceptions = []) {
    for (const f of rules) this.popups.add(f);
    for (const f of exceptions) this.popupExceptions.add(f);
  }

  /** @@…$generichide-style filters: the pages they name (by domain or $domain=) get no generic (or no) hiding. */
  addHideExceptions(filters = []) {
    for (const f of filters) {
      const hosts = f.requestDomain ? [f.requestDomain] : f.pageDomains?.include || [];
      this.hideOff[f.hide].push(...hosts);
    }
  }

  /** Which cosmetic filtering is off on `host`: { generic, specific } (both for $elemhide). */
  hidingOff(value) {
    const host = normalizeHost(value);
    const on = (list) => list.some((d) => domainMatches(host, d));
    const all = on(this.hideOff.all);
    return { generic: all || on(this.hideOff.generic), specific: all || on(this.hideOff.specific) };
  }

  /** Generic selectors without a leading class/id: one stylesheet for every page (unless $generichide). */
  genericHighFor(value) {
    const host = normalizeHost(value);
    if (this.hidingOff(host).generic) return [];
    const excepted = this.exceptedSelectors(host);
    return this.genericHigh.filter((r) => !excepted.has(r.selector) && !r.excludedHosts.some((x) => domainMatches(host, x))).map((r) => r.selector);
  }

  /** Generic selectors keyed on the classes / ids a page has (".ad", "#banner"), after exceptions. */
  genericFor(value, tokens) {
    const host = normalizeHost(value);
    if (this.hidingOff(host).generic) return [];
    const excepted = this.exceptedSelectors(host);
    const out = [];
    for (const token of tokens) {
      for (const r of this.genericByToken.get(token) || []) {
        if (!excepted.has(r.selector) && !r.excludedHosts.some((x) => domainMatches(host, x))) out.push(r.selector);
      }
    }
    return out;
  }

  /** Whether a new tab opened by `pageHost` and loading `url` is a popup the lists block. */
  addRemoveparams(rules = [], exceptions = []) {
    for (const f of rules) this.removeparams.add(f);
    for (const f of exceptions) this.removeparamExceptions.add(f);
  }

  /**
   * `url` without the query parameters $removeparam filters remove (the rest keeps its exact
   * encoding, the fragment stays), or null when nothing is removed. Filters without types apply to
   * every request type, pages included. Regex forms test "name=value", as in uBlock Origin.
   */
  cleanUrl({ url, pageHost = "", type = "document" }) {
    const q = url.indexOf("?");
    if (q < 0) return null;
    const hash = url.indexOf("#", q);
    const end = hash < 0 ? url.length : hash;
    const pairs = url.slice(q + 1, end).split("&").filter(Boolean);
    if (!pairs.length) return null;
    let requestHost;
    try {
      requestHost = normalizeHost(new URL(url).hostname);
    } catch {
      return null;
    }
    pageHost = normalizeHost(pageHost || requestHost);
    const ctx = { url, requestHost, pageHost, type, thirdParty: !sameSite(requestHost, pageHost) };
    const fits = (f) => applies({ ...f, types: f.types.length ? f.types : [type] }, ctx);
    const excepted = [...new Set(this.removeparamExceptions.candidates(requestHost, url))].filter(fits).map((f) => f.removeparam);
    if (excepted.some((r) => r.all)) return null;
    const kept = new Set(excepted.map((r) => r.name).filter(Boolean));
    const rules = [...new Set(this.removeparams.candidates(requestHost, url))].filter(fits).map((f) => f.removeparam);
    if (!rules.length) return null;
    const nameOf = (pair) => {
      const raw = pair.split("=")[0];
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    };
    const drop = (pair) => {
      const name = nameOf(pair);
      if (kept.has(name)) return false;
      return rules.some((r) => r.all || r.name === name || (r.not !== undefined && r.not !== name)
        || r.regex?.test(pair) || (r.notRegex && !r.notRegex.test(pair)));
    };
    const left = pairs.filter((pair) => !drop(pair));
    if (left.length === pairs.length) return null;
    return url.slice(0, q) + (left.length ? `?${left.join("&")}` : "") + url.slice(end);
  }

  /**
   * Where a top-level navigation to `url` really goes, per $urlskip filters (uBO: documents only), or null.
   * `blocked` = the navigation itself is blocked; then only filters with the -blocked step skip it.
   */
  skipUrl({ url, pageHost = "", blocked = false }) {
    let requestHost;
    try {
      requestHost = normalizeHost(new URL(url).hostname);
    } catch {
      return null;
    }
    pageHost = normalizeHost(pageHost || requestHost);
    const ctx = { url, requestHost, pageHost, type: "document", thirdParty: !sameSite(requestHost, pageHost) };
    const fits = (f) => applies({ ...f, types: f.types.length ? f.types : ["document"] }, ctx);
    for (const f of this.urlskipExceptions.candidates(requestHost, url, pageHost)) if (fits(f)) return null;
    for (const f of this.urlskips.candidates(requestHost, url, pageHost)) {
      if (!fits(f)) continue;
      const to = urlSkip(url, blocked, f.urlskip);
      if (to && to !== url) return to;
    }
    return null;
  }

  popupBlocked({ url, pageHost }) {
    const requestHost = new URL(url).hostname;
    const ctx = { url, requestHost, pageHost: normalizeHost(pageHost), type: "popup", thirdParty: !!pageHost && !sameSite(requestHost, pageHost) };
    const hit = (index) => [...index.candidates(requestHost, url, ctx.pageHost)].find((f) => applies({ ...f, types: [] }, ctx));
    const block = hit(this.popups);
    return block && !hit(this.popupExceptions) ? block : null;
  }

  /**
   * Should a request's host be uncloaked (its DNS canonical name checked against the filters)? Only for a
   * subdomain of the page's own site, where a tracker hides behind a CNAME, and not under @@…$cname.
   */
  uncloaks({ url, requestHost, pageHost, type }) {
    requestHost = normalizeHost(requestHost);
    pageHost = normalizeHost(pageHost);
    if (!pageHost || requestHost === pageHost || !sameSite(requestHost, pageHost) || /^[\d.]+$|:/.test(requestHost)) return false;
    return !this.first(this.cnameExceptions, { url, requestHost, pageHost, type, thirdParty: false });
  }

  /** The block decision for a request as if it went to `cname`, its host's canonical name (third party). */
  matchCname({ url, requestHost, cname, pageHost, type, method = "" }) {
    const target = url.replace(`//${requestHost}`, `//${cname}`);
    return this.match({ url: target, requestHost: cname, pageHost, type, method });
  }

  /**
   * The surrogate for a request that is blocked anyway (same arguments as match): `preferred` (the blocking
   * filter's own $redirect=) or a $redirect-rule's, unless an @@…$redirect-rule exception turns it off.
   */
  redirectRuleFor({ url, requestHost, pageHost, type }, preferred = "") {
    requestHost = normalizeHost(requestHost);
    pageHost = normalizeHost(pageHost);
    const ctx = { url, requestHost, pageHost, type, thirdParty: !!pageHost && !sameSite(requestHost, pageHost) };
    const off = [...this.redirectExceptions.candidates(requestHost, url, pageHost)].filter((f) => applies(f, ctx)).map((f) => f.redirect.resource);
    if (off.includes("")) return "";
    const usable = (name) => name && !off.includes(name);
    if (usable(preferred)) return preferred;
    return this.first(this.redirectRules, ctx, (f) => usable(f.redirect.resource))?.redirect.resource || "";
  }

  exceptedSelectors(host) {
    const excepted = new Set(this.genericCosmeticExceptions);
    for (const h of hostKeys(host)) for (const s of this.cosmeticExceptionsByHost.get(h) || []) excepted.add(s);
    return excepted;
  }

  addScriptlets(rules = [], exceptions = []) {
    this.scriptlets.push(...rules);
    this.scriptletExceptions.push(...exceptions);
    this.stats.scriptlets += rules.length;
  }

  /** All scriptlet rules as handoff data (see scriptletData). */
  scriptletData() {
    return scriptletData(this.scriptlets, this.scriptletExceptions);
  }

  /** Scriptlet calls for `host`, after host exclusions and exceptions. */
  /** The ##^ HTML filters for a page host: their parsed tasks, after #@#^ exceptions. */
  htmlFiltersFor(value) {
    const host = normalizeHost(value);
    const scoped = (r) => r.hosts.some((d) => domainMatches(host, d)) && !r.excludedHosts.some((d) => domainMatches(host, d));
    const excepted = new Set(this.htmlFilterExceptions.filter(scoped).map((e) => e.selector));
    return this.htmlFilters.filter((r) => scoped(r) && !excepted.has(r.selector)).map((r) => r.tasks);
  }

  scriptletsFor(value) {
    const host = normalizeHost(value);
    const scoped = (r) => (!r.hosts.length || r.hosts.some((d) => domainMatches(host, d))) && !r.excludedHosts.some((d) => domainMatches(host, d));
    const excepted = new Set(this.scriptletExceptions.filter(scoped).map((e) => callKey(e.call)));
    if (excepted.has("")) return [];
    const calls = new Map();
    for (const r of this.scriptlets) if (scoped(r) && !excepted.has(callKey(r.call))) calls.set(callKey(r.call), r.call);
    return [...calls.values()];
  }

  /**
   * Decide a request. `type` is a PrivaBlock resource type (see RESOURCE_TYPES), `pageHost` the
   * host of the document that made it. Returns { block, filter } where filter explains the decision.
   */
  match({ url, requestHost, pageHost, type, method = "" }) {
    requestHost = normalizeHost(requestHost);
    pageHost = normalizeHost(pageHost);
    const ctx = { url, requestHost, pageHost, type, method: method.toLowerCase(), thirdParty: !!pageHost && !sameSite(requestHost, pageHost) };

    const important = this.first(this.blocks, ctx, (f) => f.important);
    if (important) return { block: true, filter: important };
    const exception = this.first(this.exceptions, ctx);
    if (exception) return { block: false, filter: exception };
    for (const h of hostAndParents(requestHost)) {
      if (this.blockedHosts.has(h)) return { block: true, filter: { pattern: `||${h}^`, source: this.blockedHosts.get(h) } };
    }
    const block = this.first(this.blocks, ctx, (f) => !f.important);
    return block ? { block: true, filter: block } : { block: false, filter: null };
  }

  /**
   * The Content-Security-Policy values $csp filters add to a page or frame (`type` "document" or
   * "subdocument"), after exceptions: `@@…$csp` drops them all, `@@…$csp=value` drops that value.
   */
  cspFor({ url, requestHost, pageHost, type }) {
    requestHost = normalizeHost(requestHost);
    pageHost = normalizeHost(pageHost || requestHost);
    const ctx = { url, requestHost, pageHost, type, thirdParty: !sameSite(requestHost, pageHost) };
    const hits = (index) => [...new Set(index.candidates(requestHost, url, pageHost))].filter((f) => applies(f, ctx));
    const off = hits(this.cspExceptions).map((f) => f.csp);
    if (off.includes("")) return [];
    return [...new Set(hits(this.csps).map((f) => f.csp))].filter((v) => !off.includes(v));
  }

  /** $replace= filters that apply to a request (same arguments as match), in list order. */
  replacersFor({ url, requestHost, pageHost, type }) {
    requestHost = normalizeHost(requestHost);
    pageHost = normalizeHost(pageHost);
    const ctx = { url, requestHost, pageHost, type, thirdParty: !!pageHost && !sameSite(requestHost, pageHost) };
    return [...new Set(this.replacers.candidates(requestHost, url, pageHost))].filter((f) => applies(f, ctx));
  }

  first(index, ctx, extra) {
    for (const f of index.candidates(ctx.requestHost, ctx.url, ctx.pageHost)) {
      if ((!extra || extra(f)) && applies(f, ctx)) return f;
    }
    return null;
  }

  /** Selectors to hide on `host`, after host exclusions and #@# exceptions (plain CSS only). */
  cosmeticFor(value) {
    return this.cosmeticRulesFor(value).filter((r) => !r.procedural).map((r) => r.selector);
  }

  /** Procedural filters for `host` ({ tasks, action } each, see procedural.js). */
  proceduralFor(value) {
    return this.cosmeticRulesFor(value).filter((r) => r.procedural).map((r) => r.procedural);
  }

  cosmeticRulesFor(value) {
    const host = normalizeHost(value);
    if (this.hidingOff(host).specific) return [];
    const excepted = this.exceptedSelectors(host);
    const rules = new Map();
    for (const h of hostKeys(host)) {
      for (const rule of this.cosmeticByHost.get(h) || []) {
        if (excepted.has(rule.selector) || rule.excludedHosts.some((x) => domainMatches(host, x))) continue;
        rules.set(rule.selector, rule);
      }
    }
    return [...rules.values()];
  }
}

/** The leading ".class" or "#id" of a selector ("" if it starts with anything else). */
export function genericKey(selector) {
  const m = /^([.#][A-Za-z_][\w-]*)(?![\w\\-])/.exec(selector);
  return m ? m[1] : "";
}

function applies(f, ctx) {
  if (f.types.length && !f.types.includes(ctx.type)) return false;
  if (f.excludedTypes.includes(ctx.type)) return false;
  if (!f.types.includes("document") && ctx.type === "document") return false;
  if (f.party === "third" && !ctx.thirdParty) return false;
  if (f.party === "first" && ctx.thirdParty) return false;
  if (!allowedBy(f.pageDomains, ctx.pageHost)) return false;
  if (!allowedBy(f.to, ctx.requestHost)) return false;
  if (f.denyallow?.some((d) => domainMatches(ctx.requestHost, d))) return false;
  // $method: a request whose method isn't known (popups, link cleaning) never matches an include list
  if (f.method && (f.method.exclude.includes(ctx.method) || (f.method.include.length && !f.method.include.includes(ctx.method)))) return false;
  return f.regex.test(ctx.url);
}
