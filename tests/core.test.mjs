import { test } from "node:test";
import assert from "node:assert/strict";
import { siteOf, sameSite, hostOfInput } from "../src/core/psl.js";
import { parseList, parseNetworkFilter, badfiltersOf } from "../src/core/filters.js";
import { Engine, patternToken } from "../src/core/engine.js";
import { listToRules, filterToRule, removeparamRules, fitDynamicLimits, siteSwitchRules, relaxedRegexRule } from "../src/core/dnr.js";
import { enabledLists, PROFILES, LISTS, tooManyLists } from "../src/core/lists.js";
import { quillCount, quillShape } from "../src/core/quills.js";
import { loadSettings, pickerFilter, withFilter, backupOf, backupValues, switchOn, withSwitch } from "../src/core/runtime.js";
import { parseScriptletCall, scriptletData, scriptletShards, hostMatches } from "../src/core/scriptlets.js";
import { parseProcedural, isProcedural } from "../src/core/procedural.js";
import { parseCosmeticFilter } from "../src/core/filters.js";
import { urlSkip } from "../src/core/urlskip.js";
import { companyOf, companyName, companyKind, addHit, prune, summary, pageCompanies } from "../src/core/report.js";

const engineFor = (text) => {
  const e = new Engine();
  e.add(parseList(text, "test"));
  return e;
};
const req = (url, page, type = "script") => ({ url, requestHost: new URL(url).hostname, pageHost: page, type });

test("sites follow the Public Suffix List", () => {
  assert.equal(siteOf("www.bbc.co.uk"), "bbc.co.uk");
  assert.equal(siteOf("haber.example.com.tr"), "example.com.tr");
  assert.equal(siteOf("a.github.io"), "a.github.io");
  assert.equal(siteOf("x.y.ck"), "x.y.ck"); // *.ck
  assert.equal(siteOf("www.ck"), "www.ck"); // !www.ck
  assert.equal(siteOf("192.168.1.10"), "192.168.1.10");
  assert.equal(sameSite("bbc.co.uk", "gov.co.uk"), false);
  assert.equal(sameSite("cdn.example.com.tr", "www.example.com.tr"), true);
});

test("$third-party distinguishes .com.tr sites", () => {
  const e = engineFor("||tracker.com.tr^$third-party");
  assert.equal(e.match(req("https://tracker.com.tr/t.js", "news.example.com.tr")).block, true);
  assert.equal(e.match(req("https://tracker.com.tr/t.js", "www.tracker.com.tr")).block, false);
});

test("exceptions beat blocks, $important beats exceptions", () => {
  const e = engineFor(["||ads.example.com^", "@@||ads.example.com/ok.js", "||evil.example^$important", "@@||evil.example^"].join("\n"));
  assert.equal(e.match(req("https://ads.example.com/x.js", "site.org")).block, true);
  assert.equal(e.match(req("https://ads.example.com/ok.js", "site.org")).block, false);
  assert.equal(e.match(req("https://evil.example/x.js", "site.org")).block, true);
});

test("types, domain= and hosts files", () => {
  const e = engineFor(["/banner/*$image,domain=news.com|~sports.news.com", "0.0.0.0 tracker.net # comment"].join("\n"));
  assert.equal(e.match(req("https://cdn.org/banner/a.png", "news.com", "image")).block, true);
  assert.equal(e.match(req("https://cdn.org/banner/a.png", "news.com", "script")).block, false);
  assert.equal(e.match(req("https://cdn.org/banner/a.png", "sports.news.com", "image")).block, false);
  assert.equal(e.match(req("https://sub.tracker.net/p", "x.com")).block, true);
});

test("token index only uses whole tokens (no misses next to * or edges)", () => {
  assert.equal(patternToken("ad*banner"), "");
  assert.equal(patternToken("/ads/banner."), "banner");
  assert.equal(patternToken("||doubleclick.net^"), "doubleclick");
  const e = engineFor("ad*banner");
  assert.equal(e.match(req("https://x.com/adsbanner.js", "y.com")).block, true);
});

test("bare host names are host filters (uBlock Origin semantics)", () => {
  assert.equal(parseNetworkFilter("email.shop.example.com$image", "t").pattern, "||email.shop.example.com^");
  assert.equal(parseNetworkFilter("ads.js", "t").pattern, "ads.js"); // a file name, not a host
  const { rules } = listToRules(parseList("a.tracker.com$image\nb.tracker.com$image", "t"));
  assert.deepEqual(rules, [{ id: 1, priority: 1, action: { type: "block" }, condition: { requestDomains: ["a.tracker.com", "b.tracker.com"], resourceTypes: ["image"] } }]);
});

test("unknown options and unsupported regexes are skipped, not misapplied", () => {
  // Lookahead and backreferences: Firefox's engine runs them; Chromium's RE2 can't, so no DNR rule.
  assert.equal(engineFor(["/\\/(?=[a-z]*[0-9])[a-z0-9]{8}\\.js$/"]).match({ url: "https://cdn.x.com/ab12cd34.js", requestHost: "cdn.x.com", pageHost: "x.com", type: "script" }).block, true);
  assert.equal(filterToRule(parseNetworkFilter("/(?=ads)x/", "t")), null);
  assert.equal(filterToRule(parseNetworkFilter("/a(b)\\1/", "t")), null);
  assert.equal(parseNetworkFilter("/[unclosed/", "t"), null);
  const p = parseList("/[unclosed/\n||x.com^$header=via\n##+js(nowoif)\nexample.com##+js(no-such-scriptlet)", "t");
  assert.equal(p.unsupported, 4);
});

test("regex network filters", () => {
  const e = engineFor([
    "/\\/ad[0-9]+\\.js$/$script",
    "/^https:\\/\\/cdn\\.[a-z]+\\.com\\/pop\\//$script,domain=movies.example",
    "/track\\?id=\\d+$/",
    "@@/track\\?id=42$/$domain=ok.example",
  ].join("\n"));
  assert.equal(e.match(req("https://a.net/x/ad12.js", "site.example")).block, true);
  assert.equal(e.match(req("https://a.net/x/ad12.js?v=1", "site.example")).block, false); // "$" inside the regex, not options
  assert.equal(e.match(req("https://a.net/x/adx.js", "site.example")).block, false);
  assert.equal(e.match(req("https://cdn.foo.com/pop/a.js", "movies.example")).block, true);
  assert.equal(e.match(req("https://cdn.foo.com/pop/a.js", "www.movies.example")).block, true);
  assert.equal(e.match(req("https://cdn.foo.com/pop/a.js", "other.example")).block, false); // $domain= keeps it on its pages
  assert.equal(e.match(req("https://t.net/track?id=7", "a.example", "image")).block, true);
  assert.equal(e.match(req("https://t.net/track?id=42", "ok.example", "image")).block, false); // regex exception
  assert.equal(e.match(req("https://T.NET/TRACK?ID=7", "a.example", "image")).block, true); // case-insensitive unless match-case
});

test("cosmetic: host exclusions and #@# exceptions", () => {
  const e = engineFor(["example.com,~shop.example.com##.ad", "example.com##.promo", "blog.example.com#@#.promo"].join("\n"));
  assert.deepEqual(e.cosmeticFor("www.example.com").sort(), [".ad", ".promo"]);
  assert.deepEqual(e.cosmeticFor("shop.example.com"), [".promo"]);
  assert.deepEqual(e.cosmeticFor("blog.example.com"), [".ad"]);
  assert.deepEqual(e.cosmeticFor("other.org"), []);
});

test("DNR: domains are batched, options map, priorities order", () => {
  const p = parseList(["||a.com^", "||b.com^", "0.0.0.0 c.com", "||d.com/x.js$script,third-party,domain=e.com|~f.e.com", "@@||g.com^$image", "||h.com^$important"].join("\n"), "t");
  const { rules, skipped } = listToRules(p, 10);
  assert.equal(skipped, 0);
  assert.deepEqual(rules[0], { id: 10, priority: 1, action: { type: "block" }, condition: { requestDomains: ["a.com", "b.com", "c.com"] } });
  const d = rules.find((r) => r.condition.urlFilter === "||d.com/x.js");
  assert.deepEqual(d.condition, { urlFilter: "||d.com/x.js", resourceTypes: ["script"], domainType: "thirdParty", initiatorDomains: ["e.com"], excludedInitiatorDomains: ["f.e.com"] });
  const allow = rules.find((r) => r.action.type === "allow");
  assert.equal(allow.priority, 3);
  assert.deepEqual(allow.condition, { requestDomains: ["g.com"], resourceTypes: ["image"] });
  assert.equal(rules.find((r) => r.condition.requestDomains?.[0] === "h.com").priority, 4);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
});

test("DNR: excluded types keep main_frame excluded; non-ASCII skipped", () => {
  assert.deepEqual(filterToRule(parseNetworkFilter("/track/*$~image", "t")).condition.excludedResourceTypes, ["image", "main_frame"]);
  assert.equal(filterToRule(parseNetworkFilter("/reklamı.js", "t")), null);
});

test("profiles and per-list overrides", () => {
  assert.deepEqual(enabledLists("light", {}, "en"), PROFILES.light);
  // regional lists follow the browser's UI language, and an explicit choice still wins
  assert.ok(enabledLists("balanced", {}, "tr").includes("adguardTurkish"));
  assert.ok(!enabledLists("balanced", {}, "en").includes("adguardTurkish"));
  assert.ok(!enabledLists("balanced", { adguardTurkish: false }, "tr").includes("adguardTurkish"));
  assert.ok(enabledLists("light", { adguardTurkish: true }, "en").includes("adguardTurkish"));
  for (const profile of Object.keys(PROFILES)) assert.ok(enabledLists(profile, {}, "en").includes("privablockFixes"), profile);
  assert.ok(enabledLists("balanced", { easyCookie: true }).includes("easyCookie"));
  assert.ok(!enabledLists("strict", { adguard: false }).includes("adguard"));
});

test("quill row fills to 23 then starts again", () => {
  assert.deepEqual([0, 1, 22, 23, 24, 46, 47, 2300].map(quillCount), [0, 1, 22, 23, 1, 23, 1, 23]);
});

test("quillShape is stable and in range", () => {
  for (let i = 0; i < 23; i++) {
    const a = quillShape(i);
    assert.deepEqual(a, quillShape(i));
    assert.ok(a.h >= 11 && a.h <= 26 && a.lean >= 0.35 && a.lean <= 0.75);
  }
  assert.notEqual(quillShape(0).h, quillShape(1).h);
});

test("showBadge defaults on, also for 3.0.0 storage", async () => {
  const storage = (data) => ({ get: async () => data });
  assert.equal((await loadSettings(storage({}))).showBadge, true);
  assert.equal((await loadSettings(storage({ showBadge: false }))).showBadge, false);
});

test("scriptlet calls: aliases, escaped commas, quotes, unknown and trusted names", () => {
  assert.deepEqual(parseScriptletCall("set, a.b, true"), ["set-constant", "a.b", "true"]);
  assert.deepEqual(parseScriptletCall("acs, document.write, /ad\\,s/"), ["abort-current-script", "document.write", "/ad,s/"]);
  assert.deepEqual(parseScriptletCall("nostif.js, '1, 2', 500"), ["no-setTimeout-if", "1, 2", "500"]);
  assert.deepEqual(parseScriptletCall(""), []);
  assert.equal(parseScriptletCall("no-such-scriptlet"), null);
  assert.equal(parseScriptletCall("trusted-set-cookie, a, b"), null);
});

test("scriptlets: host scope, exclusions and #@#+js exceptions", () => {
  const e = engineFor(["example.com,~shop.example.com##+js(set, ads, false)", "example.com##+js(nowoif)", "blog.example.com#@#+js(nowoif)", "quiet.example.com#@#+js()", "##+js(nowoif)"].join("\n"));
  assert.deepEqual(e.scriptletsFor("www.example.com"), [["set-constant", "ads", "false"], ["no-window-open-if"]]);
  assert.deepEqual(e.scriptletsFor("shop.example.com"), [["no-window-open-if"]]);
  assert.deepEqual(e.scriptletsFor("blog.example.com"), [["set-constant", "ads", "false"]]);
  assert.deepEqual(e.scriptletsFor("quiet.example.com"), []);
  assert.deepEqual(e.scriptletsFor("other.org"), []); // the generic ##+js rule is not applied
});

test("scriptlet handoff data and shards keep every host and its exceptions", () => {
  const p = parseList(["a.com##+js(nowoif)", "b.a.com#@#+js(nowoif)", "c.org##+js(set, x, 1)"].join("\n"), "t");
  const data = scriptletData(p.scriptlets, p.scriptletExceptions);
  assert.deepEqual(Object.keys(data.h).sort(), ["a.com", "c.org"]);
  const shards = scriptletShards(data, 10);
  assert.equal(shards.length, 2);
  assert.deepEqual(shards[0].data.x, { "b.a.com": ['["no-window-open-if"]'] });
  assert.deepEqual(hostMatches(["a.com", "127.0.0.1", "google.*"]), ["*://*.a.com/*", "*://127.0.0.1/*"]);
});

test("procedural filters parse to tasks; plain CSS stays CSS", () => {
  assert.equal(isProcedural("div:has(> a):not(.x)"), false);
  assert.equal(parseCosmeticFilter("x.com##div:has(> a)", "t").procedural, undefined);
  assert.deepEqual(parseProcedural(".ad:has-text(Sponsored):upward(2)"), { tasks: [["css", ".ad"], ["has-text", "Sponsored"], ["upward", 2]], action: null });
  assert.deepEqual(parseProcedural("div:has(> span:-abp-contains(/Ad/i)) > a").tasks, [["css", "div"], ["has", [["css", "> span"], ["has-text", "/Ad/i"]]], ["spath", " > a"]]);
  assert.deepEqual(parseProcedural("div :has-text(x)").tasks, [["css", "div *"], ["has-text", "x"]]);
  assert.deepEqual(parseProcedural(".a:matches-css(before, content: /^Ad$/)").tasks[1], ["matches-css-before", "content", "/^Ad$/"]);
  assert.deepEqual(parseProcedural(".b:style(color: red)").action, ["style", "color: red"]);
  assert.deepEqual(parseProcedural(".b:remove()").action, ["remove"]);
  assert.equal(parseProcedural(".b:style(background: url(x))"), null);
  assert.equal(parseProcedural(".b:remove():has-text(x)"), null);
  assert.equal(parseProcedural(".b:others()"), null);
  assert.equal(parseCosmeticFilter("x.com##^script:has-text(ad)", "t").kind, "htmlFilter"); // HTML filtering (Firefox)
});

test("procedural rules and their exceptions in the engine", () => {
  const e = engineFor(["x.com##.ad:has-text(Ad)", "x.com##.plain", "y.x.com#@#.ad:has-text(Ad)"].join("\n"));
  assert.deepEqual(e.cosmeticFor("x.com"), [".plain"]);
  assert.equal(e.proceduralFor("x.com").length, 1);
  assert.deepEqual(e.proceduralFor("y.x.com"), []);
});

test("element picker rules: page host, one line, plain CSS only", () => {
  assert.equal(pickerFilter("https://www.x.com/a?b", "div.ad > span"), "www.x.com##div.ad > span");
  assert.equal(pickerFilter("https://x.com/", "a\n||evil.com^"), null);
  assert.equal(pickerFilter("https://x.com/", "+js(nowoif)"), null);
  assert.equal(pickerFilter("https://x.com/", ".a:has-text(b)"), null);
  assert.equal(pickerFilter("chrome://settings", ".a"), null);
  assert.equal(withFilter("a##.b\n", "a##.b"), "a##.b\n");
  assert.equal(withFilter("a##.b\n\n", "c##.d"), "a##.b\nc##.d");
  assert.equal(withFilter("", "c##.d"), "c##.d");
});

test("backups round-trip and reject anything else", () => {
  const settings = { profile: "strict", listOverrides: { easyCookie: true }, customLists: { custom_ab1: { id: "custom_ab1", name: "Mine", url: "https://e.com/l.txt", enabled: false } }, myFilters: "x##.y", disabledSites: ["a.com"], showBadge: false, fingerprint: true };
  const back = backupValues(JSON.parse(JSON.stringify(backupOf(settings))));
  assert.deepEqual(back, settings);
  assert.equal(backupValues({ profile: "strict" }), null);
  const hostile = backupValues({ app: "PrivaBlock", backup: 1, profile: "nope", listOverrides: { madeUp: true, easylist: "yes" }, customLists: { a: { id: "custom_x", url: "javascript:alert(1)" } }, disabledSites: ["<b>", "ok.com"] });
  assert.deepEqual(hostile, { listOverrides: {}, customLists: {}, disabledSites: ["ok.com"] });
});

test("trusted-only filters: $replace= and trusted scriptlets come from uBlock Origin's own lists only", () => {
  const text = ['||y.com/player?$xhr,1p,replace=/"adPlacements"/"no_ads"/', "y.com##+js(trusted-rpfr, a, b, player?)", "y.com##+js(rpnt, script, x, y)"].join("\n");
  const trusted = parseList(text, "ublockQuick");
  assert.equal(trusted.replacers.length, 1);
  assert.equal(trusted.scriptlets.length, 2);
  const e = new Engine();
  e.add(trusted);
  assert.equal(e.replacersFor({ url: "https://y.com/player?x=1", requestHost: "y.com", pageHost: "y.com", type: "xmlhttprequest" }).length, 1);
  assert.equal(e.replacersFor({ url: "https://y.com/player?x=1", requestHost: "y.com", pageHost: "y.com", type: "script" }).length, 0);
  for (const source of ["user", "custom_abc", "adguard"]) {
    const p = parseList(text, source);
    assert.equal(p.replacers.length + p.scriptlets.length, 0, source);
    assert.equal(p.unsupported, 3, source);
  }
});

test("generic hiding: keyed on the page's classes and ids, with exceptions and $generichide", () => {
  const e = engineFor(["##.ad-box", "###banner", "##.ad.wide", "##a[href*=\"/aff/\"]", "~safe.com##.promo", "nice.com#@#.ad-box", "@@||quiet.org^$generichide", "@@||bare.net^$elemhide", "bare.net##.x"].join("\n"));
  assert.deepEqual(e.genericFor("news.com", [".ad-box", "#banner", ".ad", ".other"]).sort(), ["#banner", ".ad-box", ".ad.wide"]);
  assert.deepEqual(e.genericHighFor("news.com"), ['a[href*="/aff/"]']);
  assert.deepEqual(e.genericFor("nice.com", [".ad-box"]), []);
  assert.deepEqual(e.genericFor("shop.safe.com", [".promo"]), []);
  assert.deepEqual(e.genericFor("www.quiet.org", [".ad-box"]), []);
  assert.deepEqual(e.genericHighFor("quiet.org"), []);
  assert.deepEqual(e.cosmeticFor("bare.net"), []); // $elemhide: no specific hiding either
  assert.equal(parseList("##+js(nowoif)\n##.a:has-text(x)", "t").unsupported, 2); // generic scriptlets / procedural: no
});

test("$popup filters close tabs a page opens, @@$popup lets them be", () => {
  const e = engineFor(["||ads.pop^$popup", "/go/offer$popup,third-party", "@@||ads.pop/ok$popup", "||ads.pop^$script"].join("\n"));
  assert.ok(e.popupBlocked({ url: "https://ads.pop/x", pageHost: "site.com" }));
  assert.equal(e.popupBlocked({ url: "https://ads.pop/ok", pageHost: "site.com" }), null);
  assert.ok(e.popupBlocked({ url: "https://other.com/go/offer", pageHost: "site.com" }));
  assert.equal(e.popupBlocked({ url: "https://site.com/go/offer", pageHost: "site.com" }), null); // first-party
  assert.equal(e.match(req("https://ads.pop/x.png", "site.com", "image")).block, false); // $popup alone doesn't block requests
});

test("$redirect and $redirect-rule pick a surrogate; DNR gets redirect rules only for $redirect", () => {
  const e = engineFor(["||imasdk.example/ima3.js$script,redirect=google-ima.js", "||cdn.example/ads.js$script,redirect-rule=noopjs", "||cdn.example^$third-party"].join("\n"));
  assert.equal(e.match(req("https://imasdk.example/ima3.js", "v.com")).filter.redirect.resource, "google-ima.js");
  assert.equal(e.redirectRuleFor(req("https://cdn.example/ads.js", "v.com")), "noopjs");
  const { rules } = listToRules(parseList("||imasdk.example/ima3.js$script,redirect=google-ima.js:5\n||x.example/a.js$redirect-rule=noopjs\n||y.example/b.js$script,redirect=unknown-thing", "t"));
  assert.deepEqual(rules[0].action, { type: "redirect", redirect: { extensionPath: "/redirects/google-ima.js" } });
  assert.equal(rules[0].priority, 2);
  assert.equal(rules.length, 2); // redirect-rule is left out; an unknown surrogate is a plain block
  assert.deepEqual(rules[1].action, { type: "block" });
});

test("$badfilter cancels the same filter, also from another list", () => {
  const listA = "||ads.example^\n||keep.example^";
  const bad = badfiltersOf("||ads.example^$badfilter");
  const p = parseList(listA, "a", bad);
  assert.deepEqual(p.hosts, ["keep.example"]);
  assert.equal(parseList("||t.example^$script\n||t.example^$script,badfilter", "b").network.length, 0);
});

test("PrivaBlock's own fixes list lets the TV country checks through other lists' blocks", async () => {
  const { readFile } = await import("node:fs/promises");
  const fixes = await readFile(new URL("../src/lists/fixes.txt", import.meta.url), "utf8");
  const hagezi = "||geoloc.hurriyet.com.tr^\n||ipcheck.tmgrup.com.tr^\n||doubleclick.net^";
  const e = new Engine();
  e.add(parseList(hagezi, "hagezi"));
  e.add(parseList(fixes, "privablockFixes"));
  for (const url of ["https://geoloc.hurriyet.com.tr/api/country", "https://ipcheck.tmgrup.com.tr/ipcheck/getcity?json=1"])
    assert.equal(e.match(req(url, "www.kanald.com.tr", "xmlhttprequest")).block, false, url);
  assert.equal(e.match(req("https://securepubads.doubleclick.net/gpt.js", "www.kanald.com.tr")).block, true);
  // Chromium: the same exceptions become allow rules, which outrank block rules
  const rules = listToRules(parseList(fixes, "privablockFixes")).rules;
  assert.ok(rules.every((r) => r.action.type === "allow" && r.priority > 1));
  const allowed = rules.flatMap((r) => r.condition.requestDomains || []);
  assert.ok(allowed.includes("geoloc.hurriyet.com.tr") && allowed.includes("ipcheck.tmgrup.com.tr"));
});

test("removeparam: forms and where they land", () => {
  const p = parseList([
    "$removeparam=utm_source", "||youtube.com^$removeparam=si", "$removeparam=/^utm_/", "$removeparam=~id",
    "||x.com^$removeparam", "$queryprune=fbclid", "@@||a.com^$removeparam=ref",
  ].join("\n"), "t");
  assert.equal(p.network.length + p.exceptions.length, 0);
  assert.equal(p.removeparams.length, 6);
  assert.deepEqual(p.removeparams[0].removeparam, { name: "utm_source" });
  assert.equal(p.removeparams[0].pattern, "");
  assert.equal(p.removeparams[1].pattern, "||youtube.com^");
  assert.ok(p.removeparams[2].removeparam.regex instanceof RegExp);
  assert.deepEqual(p.removeparams[3].removeparam, { not: "id" });
  assert.deepEqual(p.removeparams[4].removeparam, { all: true });
  assert.deepEqual(p.removeparams[5].removeparam, { name: "fbclid" });
  assert.deepEqual(p.removeparamExceptions.map((f) => f.removeparam), [{ name: "ref" }]);
});

test("cleanUrl removes parameters and keeps everything else", () => {
  const e = new Engine();
  e.add(parseList("$removeparam=utm_source\n||y.com^$removeparam=si\n$removeparam=/^fb/\n||z.com^$removeparam=~id\n@@||x.com^$removeparam=utm_source", "t"));
  const c = (url, pageHost = "") => e.cleanUrl({ url, pageHost });
  assert.equal(c("https://a.com/p?utm_source=1&id=2#top"), "https://a.com/p?id=2#top");
  assert.equal(c("https://a.com/p?utm_source=1"), "https://a.com/p");
  assert.equal(c("https://a.com/p?a=%26&utm_source=1"), "https://a.com/p?a=%26");
  assert.equal(c("https://a.com/p?UTM_SOURCE=1"), null);
  assert.equal(c("https://a.com/p?si=1"), null);
  assert.equal(c("https://y.com/w?si=1&v=2"), "https://y.com/w?v=2");
  assert.equal(c("https://a.com/?fbclid=1&q=2"), "https://a.com/?q=2");
  assert.equal(c("https://z.com/?id=1&x=2&y=3"), "https://z.com/?id=1");
  assert.equal(c("https://x.com/?utm_source=1"), null);
  assert.equal(c("https://a.com/p"), null);
});

test("removeparam to DNR: one rule per request, global names folded in", () => {
  const p = parseList([
    "$removeparam=utm_source", "$removeparam=gclid", "$removeparam=si", "$removeparam=/^utm_/",
    "||youtube.com^$removeparam=pp", "||m.youtube.com^$removeparam=mm", "@@||a.com^$removeparam=si", "@@||off.com^$removeparam",
  ].join("\n"), "t");
  const { rules, skipped } = removeparamRules(p.removeparams, p.removeparamExceptions, 10);
  assert.equal(skipped, 1);
  const names = (r) => r.action.redirect.transform.queryTransform.removeParams;
  const at = (d) => rules.find((r) => r.condition.requestDomains?.[0] === d);
  const global = rules.find((r) => !r.condition.requestDomains);
  assert.deepEqual(names(global), ["gclid", "si", "utm_source"]);
  assert.deepEqual(global.condition.excludedRequestDomains, ["a.com", "m.youtube.com", "off.com", "youtube.com"]);
  assert.deepEqual(global.condition.resourceTypes, ["main_frame", "sub_frame"]);
  assert.deepEqual(names(at("a.com")), ["gclid", "utm_source"]);
  assert.deepEqual(names(at("youtube.com")), ["gclid", "pp", "si", "utm_source"]);
  assert.deepEqual(at("youtube.com").condition.excludedRequestDomains, ["m.youtube.com"]);
  assert.deepEqual(names(at("m.youtube.com")), ["gclid", "mm", "pp", "si", "utm_source"]);
  assert.equal(at("off.com"), undefined);
  assert.equal(rules[0].id, 10);
  assert.ok(rules.every((r) => r.priority === 1));
  const scoped = removeparamRules(parseList("$removeparam=epi,domain=microsoft.com|xbox.com", "t").removeparams).rules;
  assert.deepEqual(scoped.map((r) => r.condition.requestDomains), [["microsoft.com"], ["xbox.com"]]);
  assert.ok(scoped.every((r) => r.condition.initiatorDomains === undefined));
});

test("AdGuard URL Tracking is on in every profile", () => {
  for (const profile of Object.keys(PROFILES)) assert.ok(enabledLists(profile).includes("adguardUrlTracking"), profile);
});

test("urlSkip steps", () => {
  const b64 = btoa("https://shop.example/item?a=1");
  assert.equal(urlSkip("https://t.co/r?url=https%3A%2F%2Fa.example%2Fx", false, ["?url"]), "https://a.example/x");
  assert.equal(urlSkip(`https://t.co/r?u=${b64}`, false, ["?u", "-base64"]), "https://shop.example/item?a=1");
  assert.equal(urlSkip(`https://t.co/r?u=${b64.replace(/\+/g, "-").replace(/\//g, "_")}`, false, ["?u", "-safebase64"]), "https://shop.example/item?a=1");
  assert.equal(urlSkip("https://t.co/r#https://a.example/", false, ["#"]), "https://a.example/");
  assert.equal(urlSkip("https://t.co/r?a.example/p=", false, ["&1", "+https"]), "https://a.example/p");
  assert.equal(urlSkip("https://m.example/CL0/https:%2F%2Fa.example%2Fz/1/ab-12/", false, ["/\\/CL0\\/(http.*?)\\/\\d\\/[a-f0-9-]+\\//", "-uricomponent"]), "https://a.example/z");
  assert.equal(urlSkip("https://t.co/r?url=javascript:alert(1)", false, ["?url"]), undefined); // only http(s)
  assert.equal(urlSkip("https://t.co/r?x=1", false, ["?url"]), undefined);
  assert.equal(urlSkip("https://t.co/r?url=https://a.example/", true, ["?url"]), undefined);
  assert.equal(urlSkip("https://t.co/r?url=https://a.example/", true, ["?url", "-blocked"]), "https://a.example/");
  assert.equal(urlSkip("https://t.co/r?url=https://a.example/", false, ["?url", "-nope"]), undefined);
});

test("$urlskip: top-level navigations only, exceptions win", () => {
  const e = engineFor([
    "||out.example/go^$urlskip=?to,doc",
    "||wattpad.com/et*^l=http$doc,urlskip=?l",
    "@@||out.example/go?keep$urlskip",
  ].join("\n"));
  assert.equal(e.skipUrl({ url: "https://out.example/go?to=https%3A%2F%2Fdest.example%2F" }), "https://dest.example/");
  assert.equal(e.skipUrl({ url: "https://www.wattpad.com/et?x=1&l=https://dest.example/a" }), "https://dest.example/a");
  assert.equal(e.skipUrl({ url: "https://out.example/go?keep&to=https://dest.example/" }), null);
  assert.equal(e.skipUrl({ url: "https://other.example/go?to=https://dest.example/" }), null);
  assert.equal(e.match(req("https://out.example/go?to=x", "a.com")).block, false); // not a block filter
});

test("$denyallow, $method and $all", () => {
  const e = engineFor([
    "*$script,3p,denyallow=cdn.example|static.example,domain=site.example",
    "||api.example/collect$xhr,method=post",
    "||pop.example^$all",
  ].join("\n"));
  assert.equal(e.match(req("https://evil.example/a.js", "site.example")).block, true);
  assert.equal(e.match(req("https://x.cdn.example/a.js", "site.example")).block, false);
  assert.equal(e.match(req("https://evil.example/a.js", "other.example")).block, false);
  const post = { ...req("https://api.example/collect", "a.example", "xmlhttprequest"), method: "POST" };
  assert.equal(e.match(post).block, true);
  assert.equal(e.match({ ...post, method: "GET" }).block, false);
  assert.equal(e.match(req("https://pop.example/i.png", "a.example", "image")).block, true);
  assert.ok(e.popupBlocked({ url: "https://pop.example/land", pageHost: "a.example" }));
  assert.equal(parseNetworkFilter("$xhr,method=bogus", "t"), null);
  assert.equal(parseNetworkFilter("*$script,denyallow=~a.com", "t"), null);
});

test("$denyallow and $method to DNR", () => {
  const deny = filterToRule(parseNetworkFilter("*$script,3p,denyallow=cdn.example,domain=site.example", "t"));
  assert.equal(deny.condition.urlFilter, undefined);
  assert.deepEqual(deny.condition.excludedRequestDomains, ["cdn.example"]);
  assert.deepEqual(deny.condition.initiatorDomains, ["site.example"]);
  const post = filterToRule(parseNetworkFilter("||api.example/c$xhr,method=post|~get", "t"));
  assert.deepEqual([post.condition.requestMethods, post.condition.excludedRequestMethods], [["post"], ["get"]]);
});

test("site.* hosts (uBO entities) match the site under any public suffix", () => {
  const e = engineFor([
    "hdfilmcehennemi.*##.money-wrapper",
    "hdfilmcehennemi.*##body:style(padding-top: 0 !important;)",
    "hdfilmcehennemi.*##+js(set-constant, isFirstLoad, false)",
    "||hdfilmcehennemi.*/ads/$domain=hdfilmcehennemi.*",
    "~hdfilmcehennemi.*##.generic-x",
    "##.generic-x",
  ].join("\n"));
  for (const host of ["www.hdfilmcehennemi.nl", "hdfilmcehennemi.com.tr"]) {
    assert.deepEqual(e.cosmeticFor(host), [".money-wrapper"], host);
    assert.equal(e.proceduralFor(host).length, 1);
    assert.deepEqual(e.scriptletsFor(host), [["set-constant", "isFirstLoad", "false"]]);
    assert.equal(e.match(req(`https://${host}/ads/x.js`, host)).block, true);
  }
  assert.deepEqual(e.cosmeticFor("hdfilmcehennemi.nl.example.com"), []);
  assert.deepEqual(e.cosmeticFor("nothdfilmcehennemi.nl"), []);
  assert.equal(e.match(req("https://www.hdfilmcehennemi.nl/ads/x.js", "other.com")).block, false);
});

test("site.* scriptlets: their own shard runs on every page and picks the host", () => {
  const { scriptlets, scriptletExceptions } = parseList("hdfilmcehennemi.*##+js(nobab)\nexample.com##+js(nofab)", "t");
  const shards = scriptletShards(scriptletData(scriptlets, scriptletExceptions));
  assert.deepEqual(shards.map((s) => s.matches), [["*://*.example.com/*"], ["http://*/*", "https://*/*"]]);
  assert.deepEqual(Object.keys(shards[1].data.h), ["hdfilmcehennemi.*"]);
  assert.equal(filterToRule(parseNetworkFilter("||ads.example^$domain=hdfilmcehennemi.*", "t")), null); // DNR has no wildcard domains
});

test("companyOf: suffix walk on whole labels", () => {
  assert.equal(companyName(companyOf("static.hotjar.com")), "Hotjar");
  assert.equal(companyOf("nothotjar.com"), -1);
  assert.equal(companyName(companyOf("connect.facebook.net")), "Meta Platforms");
  assert.equal(companyKind(companyOf("www.google-analytics.com")), companyKind(companyOf("doubleclick.net"))); // one kind per company
  assert.equal(companyOf(""), -1);
});

test("report week: add, prune at 7 days, summary order", () => {
  const g = companyOf("doubleclick.net"), h = companyOf("hotjar.com");
  const w = {};
  for (let i = 0; i < 3; i++) addHit(w, "2026-11-29", "a.com", g);
  addHit(w, "2026-11-29", "b.com", h); addHit(w, "2026-11-29", "b.com", g);
  addHit(w, "2026-11-22", "old.com", h); // 7 days before: dropped
  addHit(w, "2026-11-23", "c.com", h); // 6 days before: kept
  addHit(w, "2026-11-29", "a.com", -1); // unknown: ignored
  const s = summary(w, "2026-11-29");
  assert.equal(s.blocked, 6);
  assert.deepEqual(s.companies.map((c) => [c.name, c.n]), [["Google", 4], ["Hotjar", 2]]);
  assert.deepEqual(s.sites.map((x) => [x.site, x.companies]), [["b.com", 2], ["a.com", 1], ["c.com", 1]]);
  assert.equal(Object.keys(prune(w, "2026-11-29")).includes("2026-11-22"), false);
  assert.deepEqual(pageCompanies({ [h]: 1, [g]: 5 }).map((c) => c.name), ["Google", "Hotjar"]);
});

test("the weekly report is on by default and survives a backup", async () => {
  const empty = { get: async () => ({}) };
  assert.equal((await loadSettings(empty)).reportEnabled, true);
  assert.equal((await loadSettings({ get: async () => ({ reportEnabled: false }) })).reportEnabled, false);
  assert.equal(backupValues({ app: "PrivaBlock", backup: 1, reportEnabled: false }).reportEnabled, false);
});

test("report week: writing a new day also drops days older than 7 (even if the report is never opened)", () => {
  const h = companyOf("hotjar.com");
  const w = {};
  addHit(w, "2026-11-20", "old.com", h);
  addHit(w, "2026-11-29", "a.com", h);
  assert.deepEqual(Object.keys(w), ["2026-11-29"]);
});

test("store notes: one changelog section, without backticks", async () => {
  const { releaseNotes } = await import("../tools/store-notes.mjs");
  const log = "# Changelog\n\n## 3.4.0 — 2026-11-29\n\n- Report `x`\n\n## 3.3.0 — 2026-11-29\n\n- Old\n";
  assert.equal(releaseNotes(log, "3.4.0"), "- Report x");
  assert.equal(releaseNotes(log, "3.3.0"), "- Old");
  assert.equal(releaseNotes(log, "3.4"), "");
});

test("PrivaBlock – Türkiye is on for Turkish browsers only and every rule parses", async () => {
  const { readFile } = await import("node:fs/promises");
  assert.ok(enabledLists("balanced", {}, "tr").includes("privablockTurkiye"));
  assert.ok(!enabledLists("balanced", {}, "en").includes("privablockTurkiye"));
  const text = await readFile(new URL("../src/lists/turkiye.txt", import.meta.url), "utf8");
  const rules = text.split("\n").filter((l) => l.trim() && !l.startsWith("!"));
  assert.equal(parseList(text, "privablockTurkiye").cosmetic.length, rules.length);
});

test("the many-lists warning stays off for every profile, also with Turkish lists", () => {
  for (const profile of Object.keys(PROFILES)) assert.equal(tooManyLists(enabledLists(profile, {}, "tr")), false, profile);
  const extra = Object.keys(LISTS).filter((id) => LISTS[id].group !== "regional" && !PROFILES.strict.includes(id))[0];
  assert.equal(tooManyLists([...PROFILES.strict, extra]), true);
});

test("$csp filters add a policy to pages and frames, exceptions take it away", () => {
  const e = engineFor([
    "||bad.example^$csp=script-src 'none'",
    "$csp=worker-src 'none',domain=video.example",
    "||frames.example^$subdocument,csp=sandbox allow-scripts",
    "@@||bad.example/ok/$csp",
    "@@||video.example/live/$csp=worker-src 'none'",
  ].join("\n"));
  const doc = (url, page = new URL(url).hostname) => e.cspFor({ url, requestHost: new URL(url).hostname, pageHost: page, type: "document" });
  assert.deepEqual(doc("https://bad.example/page"), ["script-src 'none'"]);
  assert.deepEqual(doc("https://bad.example/ok/page"), []);
  assert.deepEqual(doc("https://video.example/watch"), ["worker-src 'none'"]);
  assert.deepEqual(doc("https://video.example/live/1"), []);
  assert.deepEqual(doc("https://other.example/"), []);
  assert.deepEqual(e.cspFor({ url: "https://frames.example/f", requestHost: "frames.example", pageHost: "a.example", type: "subdocument" }), ["sandbox allow-scripts"]);
  assert.deepEqual(doc("https://frames.example/f"), []); // $subdocument: frames only
  assert.equal(e.match(req("https://bad.example/x.js", "a.example")).block, false); // a $csp filter blocks nothing
});

test("Chromium: regex filters become regexFilter rules", () => {
  const { rules } = listToRules(parseList("/\\/ad[0-9]+\\.js$/$script,domain=a.com\n@@/x\\?id=1$/", "t"));
  assert.deepEqual(rules.map((r) => [r.action.type, r.condition.regexFilter, r.condition.initiatorDomains]), [["block", "\\/ad[0-9]+\\.js$", ["a.com"]], ["allow", "x\\?id=1$", undefined]]);
});

test("Chromium: $csp filters become header rules on pages (by address) and frames (by page)", () => {
  const { rules } = listToRules(parseList("$csp=worker-src 'none',domain=v.example\n@@||v.example/live/$csp", "t"));
  const add = rules.filter((r) => r.action.type === "modifyHeaders");
  assert.deepEqual(add.map((r) => [r.condition.resourceTypes[0], r.condition.requestDomains, r.condition.initiatorDomains]), [["main_frame", ["v.example"], undefined], ["sub_frame", undefined, ["v.example"]]]);
  assert.equal(add[0].action.responseHeaders[0].value, "worker-src 'none'");
  const allow = rules.filter((r) => r.action.type === "allow");
  assert.equal(allow.length, 2);
  assert.ok(allow.every((r) => r.priority > add[0].priority && r.condition.urlFilter === "||v.example/live/"));
});

test("per-site switches: stored per site, rules for Chromium", () => {
  let sw = withSwitch({}, "noScript", "news.example", true);
  sw = withSwitch(sw, "noFonts", "news.example", true);
  const settings = { siteSwitches: sw };
  assert.equal(switchOn(settings, "noScript", "www.news.example"), true);
  assert.equal(switchOn(settings, "noMedia", "news.example"), false);
  assert.equal(switchOn(settings, "noScript", "other.example"), false);
  assert.deepEqual(withSwitch(sw, "noScript", "news.example", false).noScript, []);
  const rules = siteSwitchRules(sw);
  assert.deepEqual(rules.map((r) => [r.action.type, r.condition.resourceTypes[0]]), [["modifyHeaders", "main_frame"], ["modifyHeaders", "sub_frame"], ["block", "font"]]);
  assert.ok(rules.every((r) => r.priority > 100)); // above "protection off for this site"
  assert.deepEqual(backupValues({ ...backupOf({ siteSwitches: sw }), app: "PrivaBlock", backup: 1 }).siteSwitches.noFonts, ["news.example"]);
});

test('page-wide filters ("*$frame,domain=", "$…,redirect-rule=…,domain=") apply to every request of those pages', () => {
  const e = engineFor("*$frame,domain=clik.example\n*$script,domain=v.example,redirect-rule=noopjs\n||ads.example^\n*$image");
  assert.equal(e.match(req("https://any.example/f.html", "clik.example", "subdocument")).block, true);
  assert.equal(e.match(req("https://any.example/f.html", "sub.clik.example", "subdocument")).block, true);
  assert.equal(e.match(req("https://any.example/a.js", "clik.example")).block, false); // frames only
  assert.equal(e.match(req("https://any.example/f.html", "other.example", "subdocument")).block, false);
  assert.equal(e.match(req("https://any.example/a.png", "other.example", "image")).block, false); // "*" without domain= stays refused
  assert.equal(e.redirectRuleFor(req("https://ads.example/x.js", "v.example")), "noopjs");
  assert.equal(e.match(req("https://cdn.example/app.js", "v.example")).block, false); // redirect-rule alone blocks nothing
  // @@…$redirect-rule turns the surrogate off (all, or only the named one); the request stays blocked.
  const x = engineFor("||ads.example^$script,redirect=noopjs\n*$script,redirect-rule=noop.js,domain=v.example\n@@||ads.example^$redirect-rule,domain=w.example\n@@||ads.example/x.js$redirect=noopjs,domain=v.example");
  assert.equal(x.redirectRuleFor(req("https://ads.example/x.js", "w.example"), "noopjs"), "");
  assert.equal(x.match(req("https://ads.example/x.js", "w.example")).block, true);
  assert.equal(x.redirectRuleFor(req("https://ads.example/x.js", "v.example"), "noopjs"), "noop.js");
  assert.equal(x.redirectRuleFor(req("https://ads.example/x.js", "u.example"), "noopjs"), "noopjs");
  assert.equal(listToRules(parseList("@@||ads.example^$redirect=noopjs", "t")).rules.length, 0); // never an allow rule
  const { rules } = listToRules(parseList("*$frame,domain=clik.example", "t"));
  assert.deepEqual(rules.map((r) => [r.action.type, r.condition.urlFilter, r.condition.initiatorDomains, r.condition.resourceTypes]), [["block", undefined, ["clik.example"], ["sub_frame"]]]);
});

test("##^ HTML filters: parsed for their hosts, #@#^ exceptions, responseheader and generic ones refused", () => {
  const p = parseList([
    "abema.example##^script:has-text(NREUM)",
    "a.example,b.example##^script[async]",
    "b.example#@#^script[async]",
    "##^script",
    "x.example##^responseheader(set-cookie)",
  ].join("\n"), "t");
  assert.equal(p.htmlFilters.length, 2);
  assert.equal(p.unsupported, 2);
  const e = engineFor("abema.example##^script:has-text(NREUM)\na.example,b.example##^script[async]\nb.example#@#^script[async]");
  assert.deepEqual(e.htmlFiltersFor("www.abema.example"), [[["css", "script"], ["has-text", "NREUM"]]]);
  assert.deepEqual(e.htmlFiltersFor("a.example"), [[["css", "script[async]"]]]);
  assert.deepEqual(e.htmlFiltersFor("b.example"), []);
  assert.equal(listToRules(p).rules.length, 0); // nothing for Chromium
});

test("Chromium: a refused regex is relaxed only where it is tied to sites", () => {
  const rx = (regexFilter, extra = {}) => relaxedRegexRule({ action: { type: "block" }, condition: { regexFilter, ...extra } })?.condition.regexFilter ?? null;
  assert.equal(rx("https?:\\/\\/magesy\\.net\\/[a-z]{1,5}_[a-zA-Z0-9]{15,35}\\.js$"), "https?:\\/\\/magesy\\.net\\/[a-z]{1,5}_[a-zA-Z0-9]+\\.js$");
  assert.equal(rx("\\/[a-z0-9]{12}\\/[a-z]{97,106}$", { initiatorDomains: ["x.example"] }), "\\/[a-z0-9]+\\/[a-z]+$");
  assert.equal(rx("(https?:\\/\\/)104\\.154\\..{100,}"), null); // an IP range on any site: left out, too broad once relaxed
  assert.equal(rx("\\/ads\\/[0-9]{3}\\.js", { initiatorDomains: ["x.example"] }), null); // nothing to relax
});

test("CNAME uncloaking: first-party subdomains are checked under their canonical name", () => {
  const e = engineFor("||tracker.example^\n@@||ok.site.example^$cname");
  const req = { url: "https://metrics.site.example/t.js", requestHost: "metrics.site.example", pageHost: "www.site.example", type: "script" };
  assert.equal(e.uncloaks(req), true);
  assert.equal(e.uncloaks({ ...req, requestHost: "cdn.other.example" }), false); // third party: matched as it is
  assert.equal(e.uncloaks({ ...req, requestHost: "ok.site.example", url: "https://ok.site.example/x" }), false); // @@…$cname
  assert.equal(e.matchCname({ ...req, cname: "site.tracker.example" }).block, true);
  assert.equal(e.matchCname({ ...req, cname: "cdn.fine.example" }).block, false);
});

test("AMP: Google's copies lead to the publisher's own page", async () => {
  const { ampTarget, AMP_RULES } = await import("../src/core/amp.js");
  assert.equal(ampTarget("https://www.google.com/amp/s/www.example.com/news/1.amp?x=1"), "https://www.example.com/news/1.amp?x=1");
  assert.equal(ampTarget("https://www.google.com.tr/amp/s/haber.example.com.tr/a"), "https://haber.example.com.tr/a");
  assert.equal(ampTarget("https://www-example-com.cdn.ampproject.org/c/s/www.example.com/a/amp"), "https://www.example.com/a/amp");
  assert.equal(ampTarget("https://www.google.com/search?q=amp"), undefined);
  // the DNR copies (RE2 there, same syntax here) match the same addresses
  assert.match("https://www.google.com/amp/s/x.example/y", new RegExp(AMP_RULES[0].condition.regexFilter));
  assert.match("https://x-example.cdn.ampproject.org/c/s/x.example/y", new RegExp(AMP_RULES[1].condition.regexFilter));
});

test("tracking grade: companies and how many requests they made both count", async () => {
  const { trackingGrade } = await import("../src/core/grade.js");
  assert.equal(trackingGrade(0, 50), "");
  assert.equal(trackingGrade(1, 3), "A"); // one company, a few requests
  assert.equal(trackingGrade(1, 10), "B");
  assert.equal(trackingGrade(3, 20), "C");
  assert.equal(trackingGrade(1, 500), "D"); // one company, very busy
  assert.equal(trackingGrade(5, 200), "E"); // more companies and busy: worse
  assert.equal(trackingGrade(13, 100), "F");
  assert.ok(trackingGrade(1, 100000) < "F"); // requests alone never reach F
});

test("fake-site warning: lookalikes of known brands, never the brands themselves", async () => {
  const { lookalikeOf } = await import("../src/core/lookalike.js");
  for (const [host, brand] of [["paypa1.com", "paypal"], ["xn--pple-43d.com", "apple"], ["arnazon.de", "amazon"], ["garantibbva-giris.com", "garantibbva"],
    ["www.paypal.com.secure-login.xyz", "paypal"], ["g00gle.com.tr", "google"], ["xn--80ak6aa92e.com", "apple"], ["trendyoll.com", "trendyol"], ["hepsibruada.net", "hepsiburada"], ["e-devlet-giris.com", "edevlet"],
    ["turkcell-hediye.com", "turkcell"], ["sahibindn.com", "sahibinden"], ["steamcommunlty.com", "steamcommunity"]])
    assert.equal(lookalikeOf(host), brand, host);
  for (const host of ["paypal.com", "www.google.com.tr", "google.de", "turkiye.gov.tr", "accounts.google.com", "example.com", "news.ycombinator.com",
    "localhost", "127.0.0.1", "github.io", "tnfx1.github.io", "steamcommunity.com", "office.com", "goggles.com", "yeni-turkiye.org", "param-hesap.com", "outlook-travel.com",
    "trendyol.com", "hepsiburada.com", "turkiye.gov.tr", "facebook.com", "youtube.com", "live.com", "xbox.com"])
    assert.equal(lookalikeOf(host), "", host);
});

test("fake-site warning: the user's own protected sites are guarded too", async () => {
  const { lookalikeOf } = await import("../src/core/lookalike.js");
  const own = ["www.ornekbank.com.tr"];
  assert.equal(lookalikeOf("ornekbamk.com", own), "ornekbank.com.tr"); // one typo in a long name
  assert.equal(lookalikeOf("0rnekbank.com", own), "ornekbank.com.tr");
  assert.equal(lookalikeOf("ornekbank-giris.net", own), "ornekbank.com.tr");
  assert.equal(lookalikeOf("ornekbank.com.tr", own), "");
  assert.equal(lookalikeOf("paypa1.com", own), "paypal"); // the built-in brands still count
  assert.equal(lookalikeOf("0rnekbank.com"), ""); // only when the user asked for it
});

test("a protected site pasted from the address bar counts as its host", () => {
  assert.equal(hostOfInput("https://www.Bankam.com.tr/giris?x=1"), "www.bankam.com.tr");
  assert.equal(hostOfInput("bankam.com.tr:8443/"), "bankam.com.tr");
  assert.equal(hostOfInput(" bankam.com.tr. "), "bankam.com.tr");
  assert.equal(hostOfInput("https://"), "");
});

test("dynamic rules stay inside Chromium's unsafe and regex caps, earlier rules first", () => {
  const block = (i) => ({ id: i, action: { type: "block" }, condition: { urlFilter: `a${i}` } });
  const redirect = (i) => ({ id: i, action: { type: "redirect", redirect: { extensionPath: "/x" } }, condition: { urlFilter: `r${i}` } });
  const regex = (i) => ({ id: i, action: { type: "block" }, condition: { regexFilter: `^r${i}` } });
  const rules = [redirect(1), regex(2), block(3), redirect(4), regex(5), block(6), redirect(7)];
  const { rules: kept, dropped } = fitDynamicLimits(rules, { max: 5, unsafe: 2, regex: 1 });
  assert.deepEqual(kept.map((r) => r.id), [1, 2, 3, 4, 6]);
  assert.equal(dropped, 2);
});
