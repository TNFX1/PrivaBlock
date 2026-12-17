// The page-world scriptlets (src/content/scriptlets-main.js) run in a Node vm context that stands in for a
// page: window is the context's global, document is a stub, fetch answers from a table.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { parseScriptletCall } from "../src/core/scriptlets.js";

// As tools/build.mjs does: the google-ima scriptlet's body is the IMA redirect file.
const IMA = readFileSync(new URL("../src/redirects/google-ima.js", import.meta.url), "utf8");
const CODE = readFileSync(new URL("../src/content/scriptlets-main.js", import.meta.url), "utf8")
  .replace(/"google-ima"\(\) \{\}, \/\/ @inline redirects\/google-ima\.js/, () => `"google-ima"() {\n${IMA}\n},`);

/** A fresh "page" that has run the given filter calls (`+js(...)` bodies, as a trusted list). */
function page(bodies, responses = {}, extra = {}) {
  const calls = bodies.map((b) => parseScriptletCall(b, true));
  for (const [i, c] of calls.entries()) assert.ok(c, `not parsed: ${bodies[i]}`);
  const attrs = { "data-privablock-sl": JSON.stringify(calls) };
  const ctx = vm.createContext({
    Response, Request, Headers, setTimeout, structuredClone, URL, atob, btoa,
    MutationObserver: class { observe() {} },
    location: { hostname: "www.site.example", href: "https://www.site.example/", reload() { extra.reloads = (extra.reloads || 0) + 1; } },
    document: {
      documentElement: { getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => (attrs[k] = v), removeAttribute: (k) => delete attrs[k] },
      addEventListener() {}, getElementById: () => null, readyState: "complete", cookie: "",
      location: { href: "https://www.site.example/" },
      querySelectorAll: () => extra.elements || [],
      ...extra.document,
    },
    ...extra.globals,
    fetch: async (input) => new Response(responses[input instanceof Request ? input.url : String(input)] ?? "{}"),
  });
  vm.runInContext("globalThis.window = globalThis; globalThis.addEventListener = () => {};", ctx);
  vm.runInContext(CODE, ctx);
  return (code) => vm.runInContext(code, ctx);
}

test("json-prune: [-] removes the array item holding the path", () => {
  const run = page(["json-prune, entries.[-].command.isAd"]);
  const out = run(`JSON.stringify(JSON.parse('{"entries":[{"command":{"isAd":true}},{"command":{"v":1}},{"command":{"isAd":1}}]}'))`);
  assert.equal(out, '{"entries":[{"command":{"v":1}}]}');
});

test("json-edit-fetch-response: legacy jsonq removes matching items, only for matching URLs", async () => {
  const body = JSON.stringify({ a: { itemSectionRenderer: { contents: [{ adSlotRenderer: {} }, { video: 1 }] } } });
  const run = page(["json-edit-fetch-response, ..itemSectionRenderer.contents.*[?.adSlotRenderer], propsToMatch, /get_watch"], { "https://y/get_watch?x": body, "https://y/other": body });
  const hit = await run(`fetch("https://y/get_watch?x").then((r) => r.text())`);
  const miss = await run(`fetch("https://y/other").then((r) => r.text())`);
  assert.equal(hit, '{"a":{"itemSectionRenderer":{"contents":[{"video":1}]}}}');
  assert.equal(miss, body);
});

test("json-prune-fetch-response with propsToMatch on a Request", async () => {
  const body = JSON.stringify({ adPlacements: [1], videoDetails: { id: "x" } });
  const run = page(["json-prune-fetch-response, adPlacements adSlots, , propsToMatch, /\\/player(\\?|$)/"], { "https://y/youtubei/v1/player?k=1": body });
  const out = await run(`fetch(new Request("https://y/youtubei/v1/player?k=1", { method: "POST", body: "{}" })).then((r) => r.json())`);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { videoDetails: { id: "x" } });
});

test("trusted-rpfr replaces text in matching responses", async () => {
  const run = page([`trusted-rpfr, '"adPlacements"', '"no_ads"', player?`], { "https://y/player?a": '{"adPlacements":[1]}' });
  assert.equal(await run(`fetch("https://y/player?a").then((r) => r.text())`), '{"no_ads":[1]}');
});

test("trusted-edit-inbound-object: filters, +=, repl and ${now} on a copy", () => {
  const run = page([
    `trusted-edit-inbound-object, JSON.stringify, 0, [?.attestationRequest][?.context.client.userAgent*="channel"].context.client[?.clientName=="WEB"]+={"clientScreen":"CHANNEL"}`,
    `trusted-edit-inbound-object, JSON.stringify, 0, [?.attestationRequest][?.context.client.userAgent=/channel|inline/].playbackContext.lactMilliseconds="\${now}"`,
    `trusted-edit-inbound-object, JSON.stringify, 0, [?.attestationRequest].playbackContext.referer=repl({"regex":"(?:#reloadxhr)?$"\\,"replacement":"#reloadxhr"})`,
  ]);
  const out = JSON.parse(run(`
    window.req = { attestationRequest: {}, context: { client: { clientName: "WEB", userAgent: "Mozilla; channel" } }, playbackContext: { referer: "https://y/watch", lactMilliseconds: "-1" } };
    JSON.stringify(req)`));
  assert.equal(out.context.client.clientScreen, "CHANNEL");
  assert.match(out.playbackContext.lactMilliseconds, /^\d{13}$/);
  assert.equal(out.playbackContext.referer, "https://y/watch#reloadxhr");
  assert.equal(run("req.context.client.clientScreen"), undefined); // the page's own object is left alone
  const other = JSON.parse(run(`JSON.stringify({ context: { client: { clientName: "WEB", userAgent: "channel" } } })`));
  assert.equal(other.context.client.clientScreen, undefined); // no attestationRequest: not touched
  // as uBO, an assignment never creates a property that isn't there
  const noLact = JSON.parse(run(`JSON.stringify({ attestationRequest: {}, context: { client: { userAgent: "inline" } }, playbackContext: {} })`));
  assert.equal(noLact.playbackContext.lactMilliseconds, undefined);
});

test("assignments need a trusted list; untrusted json-edit only removes", () => {
  assert.equal(parseScriptletCall("trusted-edit-inbound-object, JSON.stringify, 0, .a=1"), null);
  assert.equal(parseScriptletCall("rpnt, script, x"), null);
  const run = page(["json-edit, .a=1", "json-edit, .b"]); // listed trusted here, but json-edit never assigns
  assert.equal(run(`JSON.stringify(JSON.parse('{"a":0,"b":2}'))`), '{"a":0}');
});

test("set-constant: several chains through the same root all apply", () => {
  const run = page(["set, yt.adSlots, undefined", "set, yt.adPlacements, undefined", "set, yt.playerAds, undefined"]);
  assert.equal(run(`var yt = { adPlacements: [1], adSlots: [2], playerAds: [3], videoDetails: 4 }; JSON.stringify(yt)`), '{"videoDetails":4}');
});

test("jsonq like uBO: a filter on an array picks its items; += appends to arrays", () => {
  const run = page(["json-edit, .items[?.ad==true]", `trusted-json-edit, .list+=["x"]`]);
  assert.equal(run(`JSON.stringify(JSON.parse('{"items":[{"ad":true},{"ad":false},{"v":1}]}'))`), '{"items":[{"ad":false},{"v":1}]}');
  assert.equal(run(`JSON.stringify(JSON.parse('{"list":["a"]}'))`), '{"list":["a","x"]}');
});

test("wrapped functions still look native", () => {
  const run = page(["json-prune, ads"]);
  assert.match(run("Function.prototype.toString.call(JSON.parse)"), /^function parse\(\) \{\s*\[native code\]\s*\}$/);
  assert.match(run("JSON.parse.toString()"), /\[native code\]/);
  assert.equal(run("JSON.parse.name"), "parse");
});

test("anti-adblock defusers: nobab skips BlockAdBlock code, nofab and popads-dummy fake the libraries", () => {
  const run = page(["nobab", "nofab", "popads-dummy"]);
  assert.equal(run(`window.ran = false; eval("window.ran = true; /* blockadblock */"); String(window.ran)`), "false");
  assert.equal(run(`eval("1 + 1")`), 2);
  assert.equal(run(`let said = ""; fuckAdBlock.onDetected(() => (said = "blocked")); typeof FuckAdBlock + typeof blockAdBlock.check`), "functionfunction");
  assert.equal(run(`JSON.stringify([typeof PopAds, popns])`), '["object","PopAds"]');
});

/** A stand-in <a>/<div> with attributes. */
function el(localName, attrs = {}, text = "") {
  return {
    localName, textContent: text,
    get href() { return new URL(attrs.href, "https://www.site.example/").href; },
    hasAttribute: (k) => k in attrs, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => (attrs[k] = String(v)),
    attrs,
  };
}

test("href-sanitizer: text, attribute and urlskip steps; only http(s)", () => {
  const b64 = btoa("https://dest.example/b");
  const elements = [
    el("a", { href: "https://out.example/?u=x" }, "  https://dest.example/a  "),
    el("a", { href: "https://out.example/r", "data-url": "https://dest.example/c" }),
    el("a", { href: `https://out.example/go?t=1&u=${b64}` }),
    el("a", { href: "https://out.example/x" }, "javascript:alert(1)"),
  ];
  page(["href-sanitizer, a, text"], {}, { elements: [elements[0], elements[3]] });
  page(["href-sanitizer, a, [data-url]"], {}, { elements: [elements[1]] });
  page(["href-sanitizer, a, ?u -base64"], {}, { elements: [elements[2]] });
  assert.deepEqual(elements.map((e) => e.attrs.href), ["https://dest.example/a", "https://dest.example/c", "https://dest.example/b", "https://out.example/x"]);
});

test("set-attr: safe values, copies, never on* handlers; trusted-set-attr takes anything", () => {
  const a = el("div", { "data-src": "img.png" });
  page(["set-attr, div, data-preroll-enabled, 0", "set-attr, div, src, [data-src]", "set-attr, div, title, hello", "set-attr, div, onclick, 1"], {}, { elements: [a] });
  assert.deepEqual(a.attrs, { "data-src": "img.png", "data-preroll-enabled": "0", src: "img.png" });
  page(["trusted-set-attr, div, title, hello"], {}, { elements: [a] });
  assert.equal(a.attrs.title, "hello");
});

test("trusted-set-cookie and set-cookie-reload", () => {
  const run = page(["trusted-set-cookie, DEVICEFP, 00000000000, , , domain, .site.example"]);
  assert.equal(run("document.cookie"), "DEVICEFP=00000000000; path=/; domain=.site.example; SameSite=Lax");
  assert.equal(page(["trusted-set-cookie, x, 1, , , domain, .elsewhere.example"])("document.cookie"), ""); // not this site's domain
  const reload = {};
  page(["set-cookie-reload, gdpr, 1"], {}, reload);
  assert.equal(reload.reloads, 1);
  const again = { document: { cookie: "gdpr=1" } };
  page(["set-cookie-reload, gdpr, 1"], {}, again);
  assert.equal(again.reloads, undefined); // already set: no reload loop
});

test("trusted-replace-argument: json:, repl: and condition", () => {
  const run = page([
    `trusted-replace-argument, parseInt, 0, json:"1800000000000", condition, /^179\\d{10}$/`,
    `trusted-replace-argument, JSON.parse, 0, repl:/"adBlockWallEnabled":true/"adBlockWallEnabled":false/, condition, adBlockWallEnabled`,
  ]);
  assert.equal(run(`parseInt("1790000000000")`), 1800000000000);
  assert.equal(run(`parseInt("42")`), 42);
  assert.equal(run(`JSON.parse('{"adBlockWallEnabled":true}').adBlockWallEnabled`), false);
});

test("trusted-replace-outbound-text rewrites a function's string result", () => {
  const run = page([`trusted-replace-outbound-text, atob, /^https:\\/\\/ads\\.example\\/.+/, about:blank`]);
  assert.equal(run(`atob(btoa("https://ads.example/x"))`), "about:blank");
  assert.equal(run(`atob(btoa("hello"))`), "hello");
});

test("m3u-prune: ad segments and their #EXTINF go", async () => {
  const m3u = "#EXTM3U\n#EXTINF:5,\nhttps://cdn.example/seg1.ts\n#EXTINF:5,\nhttps://ads.example/ad1.ts\n#EXTINF:5,\nhttps://cdn.example/seg2.ts";
  const run = page(["m3u-prune, /ads\\.example/, /a.m3u8", "m3u-prune, /cdn\\.example\\/seg2[\\s\\S]*/, other.m3u8"], { "https://v/a.m3u8": m3u, "https://v/other.m3u8": m3u });
  assert.equal(await run(`fetch("https://v/a.m3u8").then((r) => r.text())`), "#EXTM3U\n#EXTINF:5,\nhttps://cdn.example/seg1.ts\n#EXTINF:5,\nhttps://cdn.example/seg2.ts");
  assert.equal(await run(`fetch("https://v/other.m3u8").then((r) => r.text())`), "#EXTM3U\n#EXTINF:5,\nhttps://cdn.example/seg1.ts\n#EXTINF:5,\nhttps://ads.example/ad1.ts\n");
});

test("trusted-prevent-fetch answers with the given body; no-fetch-if only with keywords", async () => {
  const run = page(["trusted-prevent-fetch, ads.example/vast, <VAST version=\"3.0\"></VAST>", "no-fetch-if, pagead, length:10"]);
  assert.equal(await run(`fetch("https://ads.example/vast?x").then((r) => r.text())`), '<VAST version="3.0"></VAST>');
  assert.equal(await run(`fetch("https://g.example/pagead.js").then((r) => r.text())`), "xxxxxxxxxx");
  assert.equal(parseScriptletCall("trusted-prevent-fetch, a, b"), null);
});

test("set-local-storage-item: $remove$ with a /regex/ key removes every matching key", () => {
  const store = { totalPlayTime: "900", totalPlayTime_deadline: "1", keep: "x" };
  const localStorage = { removeItem: (k) => delete store[k], setItem: (k, v) => (store[k] = v) };
  Object.setPrototypeOf(store, null);
  const proxy = new Proxy(store, { get: (o, k) => (k in localStorage ? localStorage[k] : o[k]), ownKeys: (o) => Reflect.ownKeys(o), getOwnPropertyDescriptor: (o, k) => Reflect.getOwnPropertyDescriptor(o, k) });
  page(["set-local-storage-item, /^totalPlayTime/, $remove$"], {}, { globals: { localStorage: proxy } });
  assert.deepEqual(Object.keys(store), ["keep"]);
});

test("google-ima: the page gets the IMA SDK stand-in", () => {
  const run = page(["google-ima"]);
  assert.equal(run(`typeof window.google.ima.AdsLoader + typeof window.google.ima.AdDisplayContainer`), "functionfunction");
});

test("json-prune-var: prunes a page variable assigned as an object literal (YouTube's ytInitialData)", () => {
  const run = page(["json-prune-var, ytInitialData, grid.[-].item.adSlot"]);
  assert.equal(run(`var ytInitialData = { grid: [{ item: { video: 1 } }, { item: { adSlot: {} } }, { item: { video: 2 } }] }; JSON.stringify(window.ytInitialData)`), '{"grid":[{"item":{"video":1}},{"item":{"video":2}}]}');
  assert.equal(run(`ytInitialData = { grid: [{ item: { adSlot: 1 } }] }; JSON.stringify(ytInitialData)`), '{"grid":[]}');
});

test("trusted-suppress-native-method: matching calls abort or do nothing, others go through", () => {
  const run = page(["trusted-suppress-native-method, probe.check, /^area$/|{\"className\":\"adsbygoogle\"}, abort", "trusted-suppress-native-method, probe.make, /^area$/, prevent"],
    {}, { globals: { probe: { check: (a, b) => `ok:${a}`, make: (t) => `made:${t}` } } });
  assert.equal(run(`try { probe.check("area", { className: "adsbygoogle" }); "ran" } catch { "aborted" }`), "aborted");
  assert.equal(run(`probe.check("area", { className: "other" })`), "ok:area");
  assert.equal(run(`String(probe.make("area"))`), "undefined");
  assert.equal(run(`probe.make("div")`), "made:div");
});

test("trusted-override-element-method: the method does nothing on matching elements", () => {
  class Element { constructor(sel) { this.sel = sel; } matches(s) { return s === this.sel; } click() { return "clicked"; } }
  const run = page(["trusted-override-element-method, Element.prototype.click, a[target=\"_blank\"]"], {}, { globals: { Element } });
  assert.equal(run(`String(new Element('a[target="_blank"]').click())`), "undefined");
  assert.equal(run(`new Element("button").click()`), "clicked");
});

test("prevent-innerHTML: text matching the pattern is not set", () => {
  class Element { matches() { return true; } }
  let stored = "";
  Object.defineProperty(Element.prototype, "innerHTML", { configurable: true, get() { return stored; }, set(v) { stored = v; } });
  const run = page(["prevent-innerHTML, *, location.reload"], {}, { globals: { Element } });
  run(`const e = new Element(); e.innerHTML = "<b>hi</b>"; e.innerHTML = "<script>location.reload()</script>";`);
  assert.equal(stored, "<b>hi</b>");
});
