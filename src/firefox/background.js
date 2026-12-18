// PrivaBlock for Firefox: blocking webRequest engine (MV2, persistent background page).
import { Engine } from "../core/engine.js";
import { parseList, badfiltersOf, RESOURCE_TYPES } from "../core/filters.js";
import { redirectFile } from "../core/redirects.js";
import { LISTS, PROFILES, enabledLists } from "../core/lists.js";
import { normalizeHost, sameSite, domainMatches, siteOf } from "../core/psl.js";
import { companyOf, addHit, summary, pageCompanies } from "../core/report.js";
import { loadSettings, migrate, today, fetchList, siteForUrl, listName, pickerFilter, withFilter, backupValues, SITE_SWITCHES, switchOn, withSwitch } from "../core/runtime.js";
import { handoffCode, hostMatches, scriptletShards } from "../core/scriptlets.js";
import { ampTarget } from "../core/amp.js";
import { lookalikeOf } from "../core/lookalike.js";

const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const STATS_FLUSH_MS = 5000;
const LOG_LIMIT = 1200;

let engine = new Engine();
const state = {
  strictBypass: new Set(), // hosts let through from the "blocked" page, until the browser closes
  settings: null,
  lists: {}, // id → { ok, rules, cosmetic, updated, error, source }
  ruleCount: 0,
  cosmeticCount: 0,
  updated: 0,
  loading: null,
  tabCounts: new Map(),
  tabCompanies: new Map(), // tabId → { companyIndex: count } on the current page (privacy report)
  report: {}, // the week (see report.js); loaded at start, empty while the report is off
  reportTimer: null,
  day: today(),
  dailyBlocked: 0,
  statsTimer: null,
  log: new Map(), // tabId → entries (only while a logger is open for that tab)
  loggerPorts: new Map(), // tabId → Set(port)
};

// ------------------------------------------------------------------ filter lists

// Default lists copied into the package by tools/build.mjs (lists/starter/), for first run and offline.
let starterIndex;
async function starterList(id) {
  starterIndex ??= fetch(browser.runtime.getURL("lists/starter/index.json")).then((r) => r.json()).catch(() => ({ ids: [] }));
  const { built, ids } = await starterIndex;
  if (!ids.includes(id)) return null;
  try {
    return { text: await fetchList(browser.runtime.getURL(`lists/starter/${id}.txt`)), updated: built };
  } catch {
    return null;
  }
}

async function cachedOrFetched(id, url, force, anyAge = false) {
  // Lists shipped inside the extension change only with an update: always read the packaged copy.
  if (url.startsWith("/")) return { text: await fetchList(url), updated: Date.now(), source: "bundled" };
  const key = `list:${id}`;
  const cached = (await browser.storage.local.get(key))[key];
  const fresh = cached && (anyAge || Date.now() - cached.updated < REFRESH_AFTER_MS);
  if (cached && fresh && !force) return { text: cached.text, updated: cached.updated, source: "cache" };
  // First run: the copy packaged at build time blocks at once; the stale date gets it refreshed right after.
  if (!cached && !force) {
    const entry = await starterList(id);
    if (entry) {
      await browser.storage.local.set({ [key]: entry });
      return { ...entry, source: "starter" };
    }
  }
  try {
    const text = await fetchList(url);
    const entry = { text, updated: Date.now() };
    await browser.storage.local.set({ [key]: entry });
    return { ...entry, source: "network" };
  } catch (error) {
    if (cached) return { text: cached.text, updated: cached.updated, source: "stale", error: String(error.message || error) };
    const entry = await starterList(id);
    if (entry) return { ...entry, source: "stale", error: String(error.message || error) };
    throw error;
  }
}

/**
 * Rebuild the engine from enabled lists. `force` re-downloads everything. A request that arrives
 * while a rebuild is running is queued (one follow-up run, with the newest settings), never dropped.
 */
let queued = null;
let queuedForce = false;
// anyAge: use cached lists however old (start-up, while pages wait); a later rebuild refreshes them.
function rebuild(force = false, anyAge = false) {
  if (state.loading) {
    queuedForce ||= force;
    queued ??= state.loading.then(() => {
      const f = queuedForce;
      queued = null;
      queuedForce = false;
      return rebuild(f);
    });
    return queued;
  }
  state.loading = (async () => {
    const s = state.settings;
    const next = new Engine();
    const lists = {};
    const sources = [
      ...enabledLists(s.profile, s.listOverrides).map((id) => ({ id, url: LISTS[id].url })),
      ...Object.values(s.customLists).filter((l) => l.enabled !== false).map((l) => ({ id: l.id, url: l.url })),
    ];
    const got = {};
    for (const { id, url } of sources) {
      try {
        got[id] = await cachedOrFetched(id, url, force, anyAge);
      } catch (error) {
        lists[id] = { ok: false, rules: 0, cosmetic: 0, error: String(error.message || error) };
      }
    }
    // $badfilter in any list (or My filters) cancels the filter in every list, as in uBO.
    const badfilters = badfiltersOf(s.myFilters);
    for (const g of Object.values(got)) badfiltersOf(g.text, badfilters);
    for (const [id, g] of Object.entries(got)) {
      const parsed = parseList(g.text, id, badfilters);
      next.add(parsed);
      lists[id] = { ok: true, rules: parsed.network.length + parsed.hosts.length, cosmetic: parsed.cosmetic.length, updated: g.updated, source: g.source, error: g.error };
    }
    const mine = parseList(s.myFilters, "user", badfilters);
    next.add(mine);
    lists.user = { ok: true, rules: mine.network.length + mine.hosts.length, cosmetic: mine.cosmetic.length };
    engine = next;
    state.lists = lists;
    state.ruleCount = next.stats.network + next.stats.hosts;
    state.cosmeticCount = next.stats.cosmetic;
    state.updated = Date.now();
    await registerScriptlets();
  })().finally(() => {
    state.loading = null;
  });
  return state.loading;
}

// ------------------------------------------------------------------ scriptlets

// Registered content scripts hand every page with scriptlet filters its calls at document_start (see
// src/core/scriptlets.js), one per shard of hosts. Registered again after each rebuild and per-site switch.
let scriptletRegistrations = [];
async function registerScriptlets() {
  const excludeMatches = hostMatches(state.settings.disabledSites);
  const results = await Promise.allSettled(scriptletShards(engine.scriptletData()).map(({ data, matches }) => browser.contentScripts.register({
    matches, ...(excludeMatches.length ? { excludeMatches } : {}),
    js: [{ code: handoffCode(data) }], runAt: "document_start", allFrames: true,
  })));
  // The new set is in place before the old one goes, so no page loads in between without scriptlets.
  const old = scriptletRegistrations;
  scriptletRegistrations = [];
  for (const r of results) {
    if (r.status === "fulfilled") scriptletRegistrations.push(r.value);
    else console.error("PrivaBlock scriptlet registration failed", r.reason);
  }
  await Promise.all(old.map((r) => r.unregister().catch(() => {})));
}

// ------------------------------------------------------------------ blocking

const TYPE_FROM_FIREFOX = { main_frame: "document", sub_frame: "subdocument", beacon: "ping", imageset: "image", xslt: "other", xml_dtd: "other", web_manifest: "other", speculative: "other" };

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function siteDisabled(pageHost) {
  return state.settings.disabledSites.some((d) => domainMatches(pageHost, d));
}

// Until the lists and scriptlets are in place after a browser start, web requests wait (as in uBlock
// Origin): a tab restored at start-up would otherwise load with nothing blocked and no scriptlets.
// Capped, so a start-up that hangs can't hold the browser.
const STARTUP_HOLD_MS = 15000;
let started = null; // promise of the first rebuild; null once it is done

/** A filter that blocks a whole site (`||a.com^`, no type or page options): the ones strict blocking applies to. */
const wholeSite = (f) => /^\|\|[^/^*|]+\^$/.test(f?.pattern || "") && !f.types?.length && !f.pageDomains && !f.party;

function onBeforeRequest(d) {
  if (started && d.tabId >= 0) return started.then(() => onBeforeRequest(d));
  if (!d.url) return {};
  let requestHost, pageHost;
  try {
    requestHost = new URL(d.url).hostname;
    pageHost = d.type === "main_frame" ? requestHost : new URL(d.documentUrl || d.originUrl || d.url).hostname;
  } catch {
    return {};
  }
  const type = RESOURCE_TYPES.has(TYPE_FROM_FIREFOX[d.type] || d.type) ? TYPE_FROM_FIREFOX[d.type] || d.type : "other";
  // The popup's per-site switches hold also where protection is off: they are their own choice.
  const switched = (type === "font" && switchOn(state.settings, "noFonts", pageHost)) || (type === "media" && switchOn(state.settings, "noMedia", pageHost));
  if (switched) {
    if (state.loggerPorts.has(d.tabId)) log(d.tabId, { action: "block", type, url: d.url, filter: { pattern: type === "font" ? "no-fonts" : "no-media", source: "switch" }, pageHost, requestHost });
    countBlocked(d.tabId, 1);
    return { cancel: true };
  }
  if (siteDisabled(pageHost)) return {};
  // $removeparam: load the address without its tracking parameters (the cleaned one has none left).
  const clean = engine.cleanUrl({ url: d.url, pageHost, type });
  if (d.type === "main_frame") {
    // Fake-site warning: an address passing itself off as a known brand goes to the warning page first.
    const brand = state.settings.lookalikeWarn && !state.strictBypass.has(requestHost) && lookalikeOf(requestHost, state.settings.protectedSites);
    if (brand) return { redirectUrl: `${browser.runtime.getURL("ui/blocked.html")}?fake=${brand}#${encodeURIComponent(d.url)}` };
    // Strict blocking: a visit to a site a list blocks whole goes to the "blocked" page, which can let it through.
    if (!state.strictBypass.has(requestHost)) {
      const hit = engine.match({ url: d.url, requestHost, pageHost: requestHost, type: "document" });
      if (hit.block && wholeSite(hit.filter)) {
        if (state.loggerPorts.has(d.tabId)) log(d.tabId, { action: "block", type, url: d.url, filter: hit.filter, pageHost, requestHost });
        return { redirectUrl: `${browser.runtime.getURL("ui/blocked.html")}#${encodeURIComponent(d.url)}` };
      }
    }
    // AMP: the publisher's own page instead of Google's copy.
    const amp = ampTarget(d.url);
    if (amp) return { redirectUrl: amp };
    // $urlskip: go straight to the real destination of a tracking redirect link.
    const skip = engine.skipUrl({ url: d.url, pageHost: hostOf(d.originUrl || "") || requestHost });
    if (skip) return { redirectUrl: skip };
    return clean ? { redirectUrl: clean } : {};
  }
  const { block, filter } = engine.match({ url: d.url, requestHost, pageHost, type, method: d.method || "" });
  if (state.loggerPorts.has(d.tabId)) log(d.tabId, { action: block ? "block" : "allow", type, url: d.url, filter, pageHost, requestHost });
  if (!block) {
    if (clean) return { redirectUrl: clean };
    const replacers = engine.replacersFor({ url: d.url, requestHost, pageHost, type });
    if (replacers.length) rewriteResponse(d.requestId, replacers);
    else if (engine.uncloaks({ url: d.url, requestHost, pageHost, type })) return uncloak(d, requestHost, pageHost, type);
    return {};
  }
  countBlocked(d.tabId, 1);
  recordCompany(d.tabId, requestHost, topHostOf(d) || pageHost, d.incognito);
  // A blocked script or media file can be answered with a harmless stand-in ($redirect / $redirect-rule).
  const file = redirectFile(engine.redirectRuleFor({ url: d.url, requestHost, pageHost, type }, filter.redirect?.resource));
  if (file) return { redirectUrl: browser.runtime.getURL(`redirects/${file}`) };
  return { cancel: true };
}

// CNAME uncloaking (as uBO on Firefox): metrics.site.com can be a tracker's server behind a DNS alias.
// The alias target is checked against the filters; answers are cached per host for the session.
const cnames = new Map();
function canonicalName(host) {
  if (!cnames.has(host)) {
    if (cnames.size > 5000) cnames.clear();
    cnames.set(host, browser.dns.resolve(host, ["canonical_name"]).then((r) => (r.canonicalName && r.canonicalName !== host ? normalizeHost(r.canonicalName) : ""), () => ""));
  }
  return cnames.get(host);
}
async function uncloak(d, requestHost, pageHost, type) {
  const cname = await canonicalName(requestHost);
  if (!cname || sameSite(cname, pageHost)) return {};
  const { block, filter } = engine.matchCname({ url: d.url, requestHost, cname, pageHost, type, method: d.method || "" });
  if (!block) return {};
  if (state.loggerPorts.has(d.tabId)) log(d.tabId, { action: "block", type, url: d.url, filter: { ...filter, pattern: `${filter.pattern} (CNAME ${cname})` }, pageHost, requestHost });
  countBlocked(d.tabId, 1);
  recordCompany(d.tabId, cname, topHostOf(d) || pageHost, d.incognito);
  return { cancel: true };
}

/** Apply $replace= filters to a response body (buffered whole; UTF-8 text only, anything else passes unchanged). */
function rewriteResponse(requestId, replacers) {
  let stream;
  try {
    stream = browser.webRequest.filterResponseData(requestId);
  } catch {
    return;
  }
  const chunks = [];
  stream.ondata = (event) => chunks.push(new Uint8Array(event.data));
  stream.onstop = () => {
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) bytes.set(c, (at += c.length) - c.length);
    try {
      let text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      for (const f of replacers) text = text.replace(f.replace.regex, f.replace.replacement);
      stream.write(new TextEncoder().encode(text));
    } catch {
      stream.write(bytes);
    }
    stream.close();
  };
  stream.onerror = () => {};
}

browser.webRequest.onBeforeRequest.addListener(onBeforeRequest, { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, ["blocking"]);

// $csp filters and the "no JavaScript" switch: a Content-Security-Policy header on pages and frames.
// An added header only ever narrows what the page's own policy allows.
const NO_SCRIPT_CSP = "script-src 'none'";
function onHeadersReceived(d) {
  let requestHost, pageHost;
  try {
    requestHost = new URL(d.url).hostname;
    pageHost = d.type === "main_frame" ? requestHost : new URL(d.documentUrl || d.originUrl || d.url).hostname;
  } catch {
    return {};
  }
  const type = d.type === "main_frame" ? "document" : "subdocument";
  if (!siteDisabled(pageHost)) {
    const html = engine.htmlFiltersFor(requestHost);
    if (html.length) filterHtml(d, html);
  }
  const values = siteDisabled(pageHost) ? [] : engine.cspFor({ url: d.url, requestHost, pageHost, type });
  if (switchOn(state.settings, "noScript", pageHost)) values.push(NO_SCRIPT_CSP);
  if (!values.length) return {};
  return { responseHeaders: [...d.responseHeaders, ...values.map((value) => ({ name: "Content-Security-Policy", value }))] };
}
/**
 * ##^ HTML filters: the page's HTML is buffered, parsed, the matching elements taken out, and the rest handed
 * to the browser. UTF-8 HTML only (as most pages); anything else, or a page with no match, passes unchanged.
 */
function filterHtml(d, filters) {
  const type = d.responseHeaders.find((h) => h.name.toLowerCase() === "content-type")?.value || "";
  if (!/^\s*text\/html\b/i.test(type) || /charset\s*=\s*"?(?!utf-?8\b)[\w-]+/i.test(type)) return;
  let stream;
  try {
    stream = browser.webRequest.filterResponseData(d.requestId);
  } catch {
    return;
  }
  const chunks = [];
  stream.ondata = (event) => chunks.push(new Uint8Array(event.data));
  stream.onstop = () => {
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) bytes.set(c, (at += c.length) - c.length);
    let out = bytes;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const doc = new DOMParser().parseFromString(text, "text/html");
      const select = globalThis.privablockSelector(doc, () => new URL(d.url).pathname + new URL(d.url).search);
      let removed = 0;
      for (const tasks of filters) {
        for (const el of select(tasks)) {
          if (el === doc.documentElement || el === doc.head || el === doc.body) continue;
          el.remove();
          removed++;
        }
      }
      if (removed) {
        const dt = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}${doc.doctype.publicId ? ` PUBLIC "${doc.doctype.publicId}"` : ""}${doc.doctype.systemId ? ` "${doc.doctype.systemId}"` : ""}>\n` : "";
        out = new TextEncoder().encode(dt + doc.documentElement.outerHTML);
        countBlocked(d.tabId, removed);
      }
    } catch {}
    stream.write(out);
    stream.close();
  };
  stream.onerror = () => {};
}
// Global Privacy Control: every request says "don't sell or share my data" (Sec-GPC: 1), as in Brave.
browser.webRequest.onBeforeSendHeaders.addListener((d) => {
  if (d.requestHeaders.some((h) => h.name.toLowerCase() === "sec-gpc")) return {};
  return { requestHeaders: [...d.requestHeaders, { name: "Sec-GPC", value: "1" }] };
}, { urls: ["http://*/*", "https://*/*"] }, ["blocking", "requestHeaders"]);

browser.webRequest.onHeadersReceived.addListener(onHeadersReceived, { urls: ["http://*/*", "https://*/*"], types: ["main_frame", "sub_frame"] }, ["blocking", "responseHeaders"]);

// ------------------------------------------------------------------ popups

// A tab a page opens ($popup filters): its first web address is checked against the lists, and the tab
// closed if they block it. Tabs opened in the last few seconds by another tab are watched.
const POPUP_WATCH_MS = 4000;
const popupWatch = new Map(); // tabId → { opener page host, until }

browser.tabs.onCreated.addListener(async (tab) => {
  if (!Number.isInteger(tab.openerTabId)) return;
  const opener = await browser.tabs.get(tab.openerTabId).catch(() => null);
  const pageHost = hostOf(opener?.url || "");
  if (!pageHost || siteDisabled(pageHost)) return;
  popupWatch.set(tab.id, { pageHost, until: Date.now() + POPUP_WATCH_MS });
  if (/^https?:/.test(tab.url || "")) checkPopup(tab.id, tab.url);
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && popupWatch.has(tabId)) checkPopup(tabId, change.url);
});
browser.tabs.onRemoved.addListener((tabId) => popupWatch.delete(tabId));

function checkPopup(tabId, url) {
  const watch = popupWatch.get(tabId);
  if (!watch || Date.now() > watch.until) return popupWatch.delete(tabId);
  if (!/^https?:/.test(url)) return;
  popupWatch.delete(tabId); // only the first web address decides
  if (!engine.popupBlocked({ url, pageHost: watch.pageHost })) return;
  browser.tabs.remove(tabId).catch(() => {});
}

// ------------------------------------------------------------------ stats & badge

function countBlocked(tabId, n) {
  if (!Number.isInteger(tabId) || tabId < 0 || !Number.isInteger(n) || n < 1) return;
  const day = today();
  if (day !== state.day) {
    state.day = day;
    state.dailyBlocked = 0;
  }
  state.dailyBlocked += n;
  state.tabCounts.set(tabId, (state.tabCounts.get(tabId) || 0) + n);
  updateBadge(tabId);
  state.statsTimer ??= setTimeout(() => {
    state.statsTimer = null;
    browser.storage.local.set({ day: state.day, dailyBlocked: state.dailyBlocked }).catch(() => {});
  }, STATS_FLUSH_MS);
}

/** The tab's top page host for a request (frameAncestors lists the enclosing frames, the top page last). */
function topHostOf(d) {
  const top = d.frameAncestors?.length ? d.frameAncestors[d.frameAncestors.length - 1].url : d.type === "main_frame" ? d.url : d.documentUrl;
  return hostOf(top || "");
}

/** Privacy report: name the company behind a blocked request, on the tab's page and (unless off or private) in the week. */
function recordCompany(tabId, requestHost, pageHost, incognito) {
  const company = companyOf(requestHost);
  if (company < 0 || !Number.isInteger(tabId) || tabId < 0) return;
  const counts = state.tabCompanies.get(tabId) || {};
  counts[company] = (counts[company] || 0) + 1;
  state.tabCompanies.set(tabId, counts);
  if (incognito || !state.settings?.reportEnabled) return;
  addHit(state.report, today(), siteOf(pageHost), company);
  state.reportTimer ??= setTimeout(() => {
    state.reportTimer = null;
    // off since: nothing may come back
    if (state.settings?.reportEnabled) browser.storage.local.set({ report: state.report }).catch(() => {});
  }, STATS_FLUSH_MS);
}

function updateBadge(tabId, siteOff = false) {
  const n = siteOff || state.settings?.showBadge === false ? 0 : state.tabCounts.get(tabId) || 0;
  browser.browserAction.setBadgeText({ tabId, text: n ? (n > 999 ? "999+" : String(n)) : "" }).catch(() => {});
}

browser.browserAction.setBadgeBackgroundColor({ color: "#2f5bea" }).catch(() => {});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "loading" || !change.url) return;
  state.tabCounts.set(tabId, 0);
  state.tabCompanies.delete(tabId);
  updateBadge(tabId);
  if (state.log.has(tabId)) state.log.set(tabId, []);
});
browser.tabs.onRemoved.addListener((tabId) => {
  state.tabCounts.delete(tabId);
  state.tabCompanies.delete(tabId);
  state.log.delete(tabId);
});

// ------------------------------------------------------------------ logger

function log(tabId, { action, type, url, filter, pageHost, requestHost }) {
  const entry = {
    time: Date.now(), action, type, url,
    filter: filter?.pattern || "", source: listName(filter?.source, state.settings),
    context: pageHost, party: pageHost ? (sameSite(requestHost, pageHost) ? "1p" : "3p") : "",
  };
  const entries = state.log.get(tabId) || [];
  entries.push(entry);
  if (entries.length > LOG_LIMIT) entries.splice(0, entries.length - LOG_LIMIT);
  state.log.set(tabId, entries);
  for (const port of state.loggerPorts.get(tabId) || []) port.postMessage({ type: "entry", entry });
}

browser.runtime.onConnect.addListener((port) => {
  const tabId = Number(port.name.replace(/^logger:/, ""));
  if (!port.name.startsWith("logger:") || !Number.isInteger(tabId)) return;
  if (!state.loggerPorts.has(tabId)) state.loggerPorts.set(tabId, new Set());
  state.loggerPorts.get(tabId).add(port);
  if (!state.log.has(tabId)) state.log.set(tabId, []);
  for (const entry of state.log.get(tabId)) port.postMessage({ type: "entry", entry });
  port.onDisconnect.addListener(() => {
    const ports = state.loggerPorts.get(tabId);
    ports?.delete(port);
    if (!ports?.size) {
      state.loggerPorts.delete(tabId);
      state.log.delete(tabId);
    }
  });
});

// ------------------------------------------------------------------ fingerprinting (opt-in)

async function setFingerprint(enabled) {
  await updateSetting({ fingerprint: !!enabled });
  // Off = give the user's own Firefox setting back, never force it to false.
  if (enabled) await browser.privacy.websites.resistFingerprinting.set({ value: true });
  else await browser.privacy.websites.resistFingerprinting.clear({});
}

// ------------------------------------------------------------------ messages

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Save settings and apply them before replying, so the page that asked re-renders the new state. */
async function updateSetting(values) {
  await browser.storage.local.set(values);
  state.settings = await loadSettings(browser.storage.local);
  if (values.reportEnabled === false) await clearReport();
  // Also when a site is switched off from Settings, which reloads nothing: its tabs show no count.
  if ("showBadge" in values || "disabledSites" in values) for (const tab of await browser.tabs.query({})) updateBadge(tab.id, siteDisabled(hostOf(tab.url)));
  if (["profile", "listOverrides", "customLists", "myFilters"].some((k) => k in values)) await rebuild(false).catch(() => {});
  else if ("disabledSites" in values) await registerScriptlets();
}

async function clearReport() {
  state.report = {};
  await browser.storage.local.remove("report");
}

const handlers = {
  getReport: () => ({ enabled: !!state.settings?.reportEnabled, ...summary(state.report, today()) }),
  async setReportEnabled({ enabled }) {
    await updateSetting({ reportEnabled: !!enabled });
    return { ok: true };
  },
  async clearReport() {
    await clearReport();
    return { ok: true };
  },

  // Firefox for Android has no resistFingerprinting setting for extensions.
  getCapabilities: () => ({ browser: "firefox", fingerprint: !!browser.privacy?.websites?.resistFingerprinting, dailyStats: true, fullLogger: true, benchmark: true, bundledLists: false }),

  async getStats() {
    const tab = await activeTab();
    const site = siteForUrl(tab?.url);
    return {
      site, tabId: tab?.id, web: !!site,
      siteDisabled: !!site && siteDisabled(site),
      switches: Object.fromEntries(SITE_SWITCHES.map((n) => [n, switchOn(state.settings, n, site)])),
      pageBlocked: state.tabCounts.get(tab?.id) || 0,
      companies: pageCompanies(state.tabCompanies.get(tab?.id)),
      dailyBlocked: state.day === today() ? state.dailyBlocked : 0,
      ruleCount: state.ruleCount, loading: !!state.loading,
    };
  },

  getSettings: () => ({
    ...state.settings,
    enabled: enabledLists(state.settings.profile, state.settings.listOverrides),
    lists: state.lists, ruleCount: state.ruleCount, cosmeticCount: state.cosmeticCount,
    updated: state.updated, loading: !!state.loading,
  }),

  async setProfile({ profile }) {
    if (!PROFILES[profile]) return { ok: false };
    await updateSetting({ profile, listOverrides: {} });
    return { ok: true };
  },
  async setList({ id, enabled }) {
    if (!LISTS[id]) return { ok: false };
    await updateSetting({ listOverrides: { ...state.settings.listOverrides, [id]: !!enabled } });
    return { ok: true };
  },
  async updateFilters() {
    await rebuild(true);
    return { ok: true, ruleCount: state.ruleCount };
  },
  async addCustomList({ name, url }) {
    if (!/^https?:\/\//i.test(String(url))) return { ok: false };
    const id = `custom_${Date.now().toString(36)}`;
    await updateSetting({ customLists: { ...state.settings.customLists, [id]: { id, name: String(name).slice(0, 80), url: String(url), enabled: true } } });
    return { ok: true };
  },
  async removeCustomList({ id }) {
    const customLists = { ...state.settings.customLists };
    delete customLists[id];
    await browser.storage.local.remove(`list:${id}`);
    await updateSetting({ customLists });
    return { ok: true };
  },
  async toggleCustomList({ id, enabled }) {
    const list = state.settings.customLists[id];
    if (!list) return { ok: false };
    await updateSetting({ customLists: { ...state.settings.customLists, [id]: { ...list, enabled: !!enabled } } });
    return { ok: true };
  },
  async saveMyFilters({ text }) {
    await updateSetting({ myFilters: String(text || "") });
    return { ok: true };
  },
  async setFingerprint({ enabled }) {
    await setFingerprint(enabled);
    return { ok: true };
  },
  async setCookieReject({ enabled }) {
    await updateSetting({ cookieReject: !!enabled });
  },
  async setProtectedSites({ sites }) {
    await updateSetting({ protectedSites: (Array.isArray(sites) ? sites : []).map(normalizeHost).filter(Boolean).slice(0, 200) });
  },
  async setLookalikeWarn({ enabled }) {
    await updateSetting({ lookalikeWarn: !!enabled });
    return { ok: true };
  },
  async setShowBadge({ enabled }) {
    await updateSetting({ showBadge: !!enabled });
    return { ok: true };
  },
  async setSiteEnabled({ site, enabled, tabId }) {
    site = normalizeHost(site);
    if (!site) return { ok: false };
    const sites = new Set(state.settings.disabledSites);
    if (enabled) sites.delete(site);
    else sites.add(site);
    await updateSetting({ disabledSites: [...sites] });
    if (Number.isInteger(tabId)) browser.tabs.reload(tabId).catch(() => {});
    return { ok: true };
  },
  async setSiteSwitch({ site, name, enabled, tabId }) {
    site = normalizeHost(site);
    if (!site || !SITE_SWITCHES.includes(name)) return { ok: false };
    await updateSetting({ siteSwitches: withSwitch(state.settings.siteSwitches, name, site, !!enabled) });
    if (Number.isInteger(tabId)) browser.tabs.reload(tabId).catch(() => {});
    return { ok: true };
  },
  async openLogger() {
    const tab = await activeTab();
    if (!tab) return { ok: false };
    await browser.tabs.create({ url: browser.runtime.getURL(`ui/logger.html?tabId=${tab.id}`) });
    return { ok: true };
  },
  clearLog: ({ tabId }) => {
    if (state.log.has(tabId)) state.log.set(tabId, []);
    return { ok: true };
  },
  recordCosmetic: ({ count }, sender) => {
    countBlocked(sender.tab?.id, Number(count) || 0);
    return { ok: true };
  },
  getCosmetic: ({ host }) => {
    const h = normalizeHost(host);
    if (!h || siteDisabled(h)) return { enabled: false, selectors: [] };
    return { enabled: true, selectors: engine.cosmeticFor(h), procedural: engine.proceduralFor(h), generic: engine.genericHighFor(h), genericOff: engine.hidingOff(h).generic, consent: state.settings.cookieReject, guard: state.settings.lookalikeWarn,
      fake: state.settings.lookalikeWarn ? lookalikeOf(h, state.settings.protectedSites) : "" };
  },
  // The page's classes and ids → generic selectors that start with one of them.
  getGeneric: ({ host, tokens }) => {
    const h = normalizeHost(host);
    if (!h || siteDisabled(h) || !Array.isArray(tokens)) return { selectors: [] };
    return { selectors: engine.genericFor(h, tokens.slice(0, 5000).map(String)) };
  },
  // The "blocked" page: Firefox hands it the address itself; "Open it anyway" lets the host through.
  async strictInfo() {
    return {};
  },
  async strictBypass({ url }) {
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return { ok: false };
    }
    state.strictBypass.add(host);
    return { ok: true };
  },
  async startPicker({ mode } = {}) {
    return startPicker(await activeTab(), mode);
  },
  // From the picker in a page: the rule is built here, for the page the message came from.
  async pickerCreate({ selector }, sender) {
    const filter = sender.frameId === 0 && pickerFilter(sender.url, selector);
    if (!filter) return { ok: false };
    await updateSetting({ myFilters: withFilter(state.settings.myFilters, filter) });
    return { ok: true, filter };
  },
  async importSettings({ data }) {
    const values = backupValues(data);
    if (!values) return { ok: false };
    const { fingerprint, ...rest } = values;
    await updateSetting(rest);
    if (fingerprint !== undefined && browser.privacy?.websites?.resistFingerprinting) await setFingerprint(fingerprint);
    return { ok: true };
  },
  benchmark: () => {
    const samples = ["https://doubleclick.net/ad.js", "https://www.google-analytics.com/analytics.js", "https://example.com/app.js", "https://cdn.example.com/lib.js", "https://connect.facebook.net/en_US/fbevents.js"];
    const start = performance.now();
    let blocked = 0;
    for (let i = 0; i < 25000; i++) {
      const url = samples[i % samples.length];
      if (engine.match({ url, requestHost: new URL(url).hostname, pageHost: "example.org", type: "script" }).block) blocked++;
    }
    return { ms: Math.round(performance.now() - start), checks: 25000, blocked };
  },
};

browser.runtime.onMessage.addListener((message, sender) => {
  // Settings-changing messages are only accepted from PrivaBlock's own pages.
  const fromExtensionPage = sender.url?.startsWith(browser.runtime.getURL(""));
  const contentAllowed = ["getCosmetic", "getGeneric", "recordCosmetic", "pickerCreate"].includes(message?.type);
  const handler = handlers[message?.type];
  if (!handler || (!fromExtensionPage && !contentAllowed)) return undefined;
  return Promise.resolve(handler(message, sender));
});

// ------------------------------------------------------------------ element picker & shortcuts

async function startPicker(tab, mode = "pick") {
  mode = mode === "zap" ? "zap" : "pick";
  if (!tab || !siteForUrl(tab.url) || siteDisabled(hostOf(tab.url))) return { ok: false };
  await browser.tabs.executeScript(tab.id, { code: `globalThis.privablockPickerMode = ${JSON.stringify(mode)};`, frameId: 0 });
  await browser.tabs.executeScript(tab.id, { file: "/content/picker.js", frameId: 0 });
  return { ok: true };
}

async function toggleSite(tab) {
  const site = siteForUrl(tab?.url);
  if (!site) return;
  await handlers.setSiteEnabled({ site, enabled: siteDisabled(site), tabId: tab.id });
}

// No commands on Firefox for Android.
browser.commands?.onCommand.addListener(async (command) => {
  const tab = await activeTab();
  if (command === "pick-element") startPicker(tab).catch(() => {});
  if (command === "zap-element") startPicker(tab, "zap").catch(() => {});
  if (command === "toggle-site") toggleSite(tab).catch(() => {});
});

// ------------------------------------------------------------------ start-up

browser.alarms.create("refresh-lists", { periodInMinutes: 360 });
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "refresh-lists") rebuild(false).catch(() => {});
});

async function init() {
  const migration = await migrate(browser.storage.local);
  if (migration.resetFingerprint) await browser.privacy.websites.resistFingerprinting.clear({}).catch(() => {});
  state.settings = await loadSettings(browser.storage.local);
  const stats = await browser.storage.local.get(["day", "dailyBlocked", "report"]);
  if (stats.day === state.day) state.dailyBlocked = Number(stats.dailyBlocked) || 0;
  if (state.settings.reportEnabled && stats.report && typeof stats.report === "object") state.report = stats.report;
  await rebuild(false, true);
}

started = Promise.race([init(), new Promise((r) => setTimeout(r, STARTUP_HOLD_MS))])
  .catch((error) => console.error("PrivaBlock start-up failed", error))
  .finally(() => {
    started = null;
    // Lists that were too old to wait for are downloaded now.
    if (Object.values(state.lists).some((l) => l.updated && Date.now() - l.updated >= REFRESH_AFTER_MS)) rebuild(false).catch(() => {});
  });

// ------------------------------------------------------------------ copy clean link

browser.contextMenus.create({ id: "copyCleanLink", title: browser.i18n.getMessage("copyCleanLink"), contexts: ["link", "page"] });
browser.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== "copyCleanLink") return;
  const url = info.linkUrl || info.pageUrl;
  if (started) await started;
  // An explicit request: cleaned even on sites switched off (that switch is about not breaking pages).
  const clean = engine.cleanUrl({ url, pageHost: hostOf(info.pageUrl || url) }) || url;
  await navigator.clipboard.writeText(clean).catch((error) => console.error("PrivaBlock copy failed", error));
});
