// PrivaBlock scriptlets, run in the page's own JavaScript world (content script, world MAIN) at
// document_start. The calls for this page arrive from the isolated world (see handoff in
// src/core/scriptlets.js) through a documentElement attribute and an event. Names follow the
// uBlock Origin filter syntax; the implementations are PrivaBlock's own.
(() => {
  const ATTR = "data-privablock-sl";
  const root = document.documentElement;
  if (!root) return;

  // Global Privacy Control: the page learns the visitor objects to the sale and sharing of their data
  // (servers get the same from the Sec-GPC header). Always on, as in Brave.
  try {
    Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true, configurable: true, enumerable: true });
  } catch {}

  const win = window;
  const ran = new Set();
  const MAGIC = `PrivaBlock-${Math.random().toString(36).slice(2)}`;
  const { defineProperty, getOwnPropertyDescriptor } = Object;
  // The page's own JSON functions before any scriptlet wraps them, for the scriptlets' own use.
  const nativeParse = JSON.parse;
  const nativeStringify = JSON.stringify;
  const toStr = (v) => {
    try {
      return typeof v === "function" ? Function.prototype.toString.call(v) : String(v);
    } catch {
      return "";
    }
  };

  // ------------------------------------------------------------------ helpers

  /** "/re/flags" → RegExp, anything else → literal substring. Empty → matches everything. */
  function pattern(text) {
    if (text === undefined || text === "" || text === "*") return /^/;
    const re = /^\/(.+)\/([dgimsuy]*)$/.exec(text);
    if (re) {
      try {
        return new RegExp(re[1], re[2].replace("g", ""));
      } catch {
        return /(?!)/; // a broken pattern matches nothing rather than everything
      }
    }
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  }
  /** Like pattern, with "!" in front meaning "does not match". */
  function needle(text = "") {
    const not = text.startsWith("!");
    const re = pattern(not ? text.slice(1) : text);
    return (value) => re.test(toStr(value)) !== not;
  }
  /** A delay filter: "" any, "1000" exactly, "!1000" anything else. */
  function delayMatch(text = "") {
    if (!text) return () => true;
    const not = text.startsWith("!");
    const n = Number(not ? text.slice(1) : text);
    return (d) => (Number(d) === n) !== not;
  }

  const CONSTANTS = {
    undefined: () => undefined, false: () => false, true: () => true, null: () => null, "": () => "",
    noopFunc: () => function () {}, trueFunc: () => () => true, falseFunc: () => () => false,
    throwFunc: () => () => { throw new Error(MAGIC); },
    emptyArr: () => [], emptyObj: () => ({}), "[]": () => [], "{}": () => ({}),
    yes: () => "yes", no: () => "no", NaN: () => NaN, Infinity: () => Infinity,
  };
  /** The value a filter asks for, or `NONE` when it isn't one of the safe constants. */
  const NONE = Symbol("none");
  function constant(raw) {
    if (raw in CONSTANTS) return CONSTANTS[raw]();
    if (/^-?\d{1,5}$/.test(raw) && Math.abs(Number(raw)) <= 32767) return Number(raw);
    const quoted = /^'([^']*)'$/.exec(raw);
    if (quoted) return quoted[1];
    return NONE;
  }

  // owner → Map(prop → { value, listeners }): one accessor per property, shared by every chain through it
  // (several filters hook ytInitialPlayerResponse.adPlacements, .adSlots, .playerAds…).
  const hooks = new WeakMap();

  /**
   * Run `onLast(owner, prop)` on the object at the end of `chain` ("a.b.c" on window), now if the path
   * already exists, and again whenever a link of it is assigned later.
   */
  function onChain(chain, onLast, owner = win) {
    const dot = chain.indexOf(".");
    if (dot < 0) return onLast(owner, chain);
    const prop = chain.slice(0, dot);
    const rest = chain.slice(dot + 1);
    const visit = (v) => {
      if (v instanceof Object) onChain(rest, onLast, v);
    };
    let props = hooks.get(owner);
    const hook = props?.get(prop);
    if (hook) {
      hook.listeners.push(visit);
      return visit(hook.value);
    }
    const desc = getOwnPropertyDescriptor(owner, prop);
    const current = owner[prop];
    visit(current);
    if (desc && (!desc.configurable || desc.get || desc.set)) return;
    const shared = { value: current, listeners: [visit] };
    try {
      defineProperty(owner, prop, {
        configurable: true, enumerable: true,
        get: () => shared.value,
        set: (v) => {
          shared.value = v;
          for (const listener of shared.listeners) listener(v);
        },
      });
      if (!props) hooks.set(owner, (props = new Map()));
      props.set(prop, shared);
    } catch {}
  }

  /** Define `prop` on `owner` with a getter/setter pair; keeps an existing value readable. */
  function trapProperty(owner, prop, { get, set }) {
    const desc = getOwnPropertyDescriptor(owner, prop);
    if (desc && !desc.configurable) return;
    let value = desc && "value" in desc ? desc.value : desc?.get ? desc.get.call(owner) : undefined;
    try {
      defineProperty(owner, prop, {
        configurable: true, enumerable: desc ? desc.enumerable : true,
        get: () => (get ? get(value) : value),
        set: (v) => {
          if (set) set(v);
          value = v;
        },
      });
    } catch {}
  }

  // An abort throws an error with MAGIC in it; keep it out of the page's console and error handlers.
  let errorFilter = false;
  function abort() {
    if (!errorFilter) {
      errorFilter = true;
      win.addEventListener("error", (e) => {
        if (String(e.message || "").includes(MAGIC)) e.preventDefault(), e.stopImmediatePropagation();
      }, true);
    }
    throw new ReferenceError(MAGIC);
  }

  // Wrapped functions stay indistinguishable from the native ones: each is a Proxy of the original, and
  // Function.prototype.toString answers for the original (pages look for blockers through fetch.toString()).
  const originals = new WeakMap(); // proxy → what it wraps
  let cloaked = false;
  function cloak(proxy, original) {
    originals.set(proxy, original);
    if (cloaked) return;
    cloaked = true;
    const nativeToString = Function.prototype.toString;
    const toString = new Proxy(nativeToString, {
      apply(target, thisArg, args) {
        let fn = thisArg;
        while (originals.has(fn)) fn = originals.get(fn);
        return Reflect.apply(target, fn, args);
      },
    });
    originals.set(toString, nativeToString);
    Function.prototype.toString = toString;
  }

  /** Replace owner[name] with make(original), called with the caller's `this` and arguments. */
  function wrap(owner, name, make) {
    const original = owner[name];
    if (typeof original !== "function") return;
    const replacement = make(original);
    const proxy = new Proxy(original, { apply: (target, thisArg, args) => Reflect.apply(replacement, thisArg, args) });
    cloak(proxy, original);
    owner[name] = proxy;
  }

  // HTML text for DOMParser on pages with Trusted Types (a TrustedHTML from PrivaBlock's own policy).
  let htmlPolicy = null;
  function policy0(text) {
    if (!win.trustedTypes?.createPolicy) return text;
    try {
      htmlPolicy ??= win.trustedTypes.createPolicy(`h${Math.random().toString(36).slice(2, 10)}`, { createHTML: (t) => t });
      return htmlPolicy.createHTML(text);
    } catch {
      return text;
    }
  }

  // Pages with Trusted Types (YouTube: require-trusted-types-for 'script') refuse plain strings as script
  // text, so script edits go through PrivaBlock's own policy. Created once; reused for every edit.
  let policy = null;
  function setText(node, text) {
    if (node.nodeName === "SCRIPT" && win.trustedTypes?.createPolicy) {
      try {
        policy ??= win.trustedTypes.createPolicy(`p${Math.random().toString(36).slice(2, 10)}`, { createScript: (t) => t });
        node.textContent = policy.createScript(text);
        return;
      } catch {}
    }
    node.textContent = text;
  }

  /** Run `fn` now, when the DOM is ready, and on later DOM changes (throttled). */
  function watchDom(fn, attributes = false) {
    let timer = 0;
    const run = () => {
      timer = 0;
      try {
        fn();
      } catch {}
    };
    run();
    const later = () => (timer ||= setTimeout(run, 50));
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
    new MutationObserver(later).observe(document, { childList: true, subtree: true, attributes });
  }

  // Values a filter may store in cookies or storage: consent answers and small numbers, nothing else.
  const STORE_VALUES = /^(?:true|false|yes|no|y|n|ok|on|off|accept|accepted|allow|allowed|approved|reject|rejected|deny|denied|necessary|required|essential|nonessential|hide|hidden|checked|unchecked|dismiss|dismissed|done|-?\d{1,5}|)$/i;

  // ------------------------------------------------------------------ JSON and response helpers

  /** Trailing "name, value" pairs of a call → { name: value }. */
  function varargs(list) {
    const out = {};
    for (let i = 0; i + 1 < list.length; i += 2) out[list[i]] = list[i + 1];
    return out;
  }

  /**
   * json-prune paths ("a.b", "[]" any array item, "*" any key, "[-]" / "{-}" the array item / property
   * that contains the rest of the path) → prune(obj) = { obj, changed }; null when nothing to remove.
   * Paths in JSONPath form ($…) are left out: they belong to json-edit.
   */
  function pruner(remove, required) {
    const paths = remove.split(/ +/).filter((p) => p && !p.startsWith("$"));
    const needs = required.split(/ +/).filter(Boolean);
    if (!paths.length) return null;
    function find(obj, parts, del) {
      if (!(obj instanceof Object)) return false;
      const [head, ...rest] = parts;
      if ((head === "[-]" || head === "{-}") && rest.length) {
        let found = false;
        const keys = head === "[-]" ? (Array.isArray(obj) ? Object.keys(obj).reverse() : []) : Object.keys(obj);
        for (const k of keys) {
          if (!find(obj[k], rest, false)) continue;
          found = true;
          if (del && Array.isArray(obj)) obj.splice(Number(k), 1);
          else if (del) delete obj[k];
        }
        return found;
      }
      const keys = head === "[]" ? (Array.isArray(obj) ? Object.keys(obj) : []) : head === "*" ? Object.keys(obj) : [head];
      let found = false;
      for (const k of keys) {
        if (!(k in obj)) continue;
        if (!rest.length) {
          found = true;
          if (del) delete obj[k];
        } else if (find(obj[k], rest, del)) found = true;
      }
      return found;
    }
    return (obj) => {
      if (!(obj instanceof Object)) return { obj, changed: false };
      if (needs.length && !needs.every((p) => find(obj, p.split("."), false))) return { obj, changed: false };
      let changed = false;
      for (const p of paths) if (find(obj, p.split("."), true)) changed = true;
      return { obj, changed };
    };
  }

  /**
   * uBO's legacy JSONPath ("jsonq"), as the lists use it:
   *   ..name  .name  name  .*  [n]  [-n]  [*]  [?.a.b]  [?!.a]  [?.a==json]  [?.a=/re/]  [?.a*="x"]  ^=  $=
   * A filter keeps the current nodes that pass it. Without an assignment the matches are removed;
   * trusted calls may end with `=json`, `+={json}` (merge) or `=repl({"regex"|"pattern":…,"replacement":…})`.
   * Returns edit(obj) = { obj, changed }, or null when the query can't be read.
   */
  // Objects from any realm (a structuredClone copy, an iframe's JSON) count as objects.
  const isObj = (v) => v !== null && typeof v === "object";

  function jsonq(query, trusted) {
    const steps = [];
    let i = 0;
    let assign = null;
    const q = query.trim();
    if (!q || q.startsWith("v2:")) return null; // RFC 9535 queries: not supported yet
    const name = () => {
      const m = /^(?:\*|[A-Za-z_]\w*)/.exec(q.slice(i));
      if (!m) return null;
      i += m[0].length;
      return m[0];
    };
    const bracket = () => {
      // up to the matching "]", skipping quoted strings and /regex/ values
      let depth = 0;
      let quote = "";
      for (let j = i; j < q.length; j++) {
        const c = q[j];
        if (quote) {
          if (c === "\\") j++;
          else if (c === quote) quote = "";
        } else if (c === '"' || (c === "/" && q[j - 1] === "=")) quote = c;
        else if (c === "[") depth++;
        else if (c === "]" && --depth === 0) {
          const body = q.slice(i + 1, j);
          i = j + 1;
          return body;
        }
      }
      return null;
    };
    while (i < q.length) {
      if (q.startsWith("..", i)) {
        i += 2;
        const n = name();
        if (!n) return null;
        steps.push(["descend", n]);
      } else if (q[i] === ".") {
        i++;
        const n = name();
        if (!n) return null;
        steps.push(["child", n]);
      } else if (q[i] === "[") {
        const body = bracket();
        if (body === null) return null;
        if (body.startsWith("?")) {
          const f = filterOf(body.slice(1));
          if (!f) return null;
          steps.push(["filter", f]);
        } else if (body === "*" || body === "") steps.push(["child", "*"]);
        else if (/^-?\d+$/.test(body)) steps.push(["index", Number(body)]);
        else steps.push(["child", body.replace(/^(["'])(.*)\1$/, "$2")]);
      } else if (q[i] === "=" || q.startsWith("+=", i)) {
        if (!trusted) return null;
        const plus = q[i] === "+";
        const raw = q.slice(i + (plus ? 2 : 1));
        assign = assignmentOf(plus, raw);
        if (!assign) return null;
        break;
      } else if (i === 0) {
        const n = name();
        if (!n) return null;
        steps.push(["child", n]);
      } else return null;
    }
    if (!steps.length) return null;

    // As uBO: "[?.a.b op value]", op one of == != < <= > >= ^= $= *= (on the value as text) or =/re/[i];
    // without op, whether the property exists. "!" negates the last test. Value: 'text' or JSON.
    function filterOf(text) {
      const not = text.startsWith("!");
      const m = /^\.?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)(?:\s*(==|!=|<=|>=|\^=|\$=|\*=|<|>|=(?=\/))\s*([\s\S]*))?$/.exec(not ? text.slice(1) : text);
      if (!m) return null;
      const path = m[1].split(".");
      const last = path.pop();
      let test = null;
      if (m[2]) {
        const raw = m[3];
        let value;
        if (m[2] === "=") {
          const re = /^\/(.+)\/(i?)$/.exec(raw);
          if (!re) return null;
          try {
            value = new RegExp(re[1], re[2]);
          } catch {
            return null;
          }
          test = (v) => value.test(`${v}`); // uBO ignores "!" here
        } else {
          if (/^'.*'$/s.test(raw)) value = raw.slice(1, -1);
          else {
            try {
              value = JSON.parse(raw);
            } catch {
              return null;
            }
          }
          const check = {
            "==": (v) => v === value, "!=": (v) => v !== value,
            "<": (v) => v < value, "<=": (v) => v <= value, ">": (v) => v > value, ">=": (v) => v >= value,
            "^=": (v) => `${v}`.startsWith(value), "$=": (v) => `${v}`.endsWith(value), "*=": (v) => `${v}`.includes(value),
          }[m[2]];
          test = (v) => check(v) !== not;
        }
      }
      return (node) => {
        let owner = node;
        for (const p of path) {
          if (!isObj(owner) || !Object.hasOwn(owner, p)) return false;
          owner = owner[p];
        }
        if (!isObj(owner)) return false;
        const has = owner[last] !== undefined || Object.hasOwn(owner, last);
        if (test) return has && test(owner[last]);
        return has !== not;
      };
    }

    // As uBO: "=json" sets ("${now}" in a string becomes the time), "+=json" adds to an object or array,
    // "=repl({regex, flags, replacement})" / "=repl({pattern, replacement})" edits a string.
    function assignmentOf(plus, raw) {
      const repl = /^repl\(([\s\S]+)\)$/.exec(raw);
      try {
        if (repl) {
          const spec = JSON.parse(repl[1]);
          if (typeof spec.replacement !== "string") return null;
          const re = spec.regex !== undefined
            ? new RegExp(spec.regex, spec.flags)
            : new RegExp(String(spec.pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
          return (v) => (typeof v === "string" ? v.replace(re, spec.replacement) : v);
        }
        const value = JSON.parse(raw);
        if (plus) {
          if (!isObj(value)) return null;
          return (v) => {
            if (Array.isArray(v)) v.push(...(Array.isArray(value) ? structuredClone(value) : [structuredClone(value)]));
            else if (isObj(v)) Object.assign(v, structuredClone(value));
            return v;
          };
        }
        return () => (typeof value === "string" ? value.replace("${now}", String(Date.now())) : structuredClone(value));
      } catch {
        return null;
      }
    }

    return (root) => {
      if (!isObj(root)) return { obj: root, changed: false };
      let refs = [{ owner: null, key: null, value: root }];
      steps.forEach(([kind, arg]) => {
        const next = [];
        for (const r of refs) {
          const v = r.value;
          if (kind === "filter") {
            // as uBO: on an array the filter picks the items that pass; on an object it tests the object
            if (Array.isArray(v)) v.forEach((item, k) => arg(item) && next.push({ owner: v, key: String(k), value: item }));
            else if (arg(v)) next.push(r);
          } else if (!isObj(v)) continue;
          else if (kind === "child") {
            for (const k of arg === "*" ? Object.keys(v) : [arg]) if (Object.hasOwn(v, k)) next.push({ owner: v, key: k, value: v[k] });
          } else if (kind === "index") {
            const k = arg < 0 && Array.isArray(v) ? v.length + arg : arg;
            if (k in v) next.push({ owner: v, key: String(k), value: v[k] });
          } else if (kind === "descend") {
            const seen = new Set();
            const walk = (o) => {
              if (!isObj(o) || seen.has(o)) return;
              seen.add(o);
              for (const k of Object.keys(o)) {
                if (arg === "*" || k === arg) next.push({ owner: o, key: k, value: o[k] });
                walk(o[k]);
              }
            };
            walk(v);
          }
        }
        refs = next;
      });
      if (!refs.length) return { obj: root, changed: false };
      if (assign) {
        for (const r of refs) {
          if (r.owner) r.owner[r.key] = assign(r.value);
          else assign(r.value); // += on the root object adds in place
        }
        return { obj: root, changed: true };
      }
      // Remove, array items from the end so indexes stay right.
      const byOwner = new Map();
      for (const r of refs) if (r.owner) (byOwner.get(r.owner) || byOwner.set(r.owner, new Set()).get(r.owner)).add(r.key);
      for (const [owner, keys] of byOwner) {
        if (Array.isArray(owner)) for (const k of [...keys].map(Number).sort((a, b) => b - a)) owner.splice(k, 1);
        else for (const k of keys) delete owner[k];
      }
      return { obj: root, changed: byOwner.size > 0 };
    };
  }

  /** "/re/flags" keeping every flag (g included), for String.replace; a plain string stays a string. */
  function replacePattern(text) {
    if (!text) return null;
    const m = /^\/(.+)\/([dgimsuy]*)$/.exec(text);
    if (!m) return text;
    try {
      return new RegExp(m[1], m[2]);
    } catch {
      return null;
    }
  }

  /** trusted-replace-*-response: text → text. "*" is the whole body; `includes, x` gates it. As uBO, a plain
   *  string is replaced once, a /regex/ as its flags say. */
  function replacer(find, replacement, opts) {
    const re = find === "*" ? /^[\s\S]*$/ : replacePattern(find);
    if (!re) return null;
    const gate = opts.includes ? needle(opts.includes) : null;
    return (text) => (gate && !gate(text) ? text : text.replace(re, replacement));
  }

  /** An object edit ({ obj, changed }) as a text → text edit of a JSON body. */
  function jsonText(edit) {
    return (text) => {
      let obj;
      try {
        obj = nativeParse(text);
      } catch {
        return text;
      }
      const out = edit(obj);
      return out.changed ? nativeStringify(out.obj) : text;
    };
  }

  /** Requests a call applies to, from its propsToMatch ("url:x method:POST" or a bare URL pattern). */
  function requestFilter(opts) {
    const test = requestTest(opts.propsToMatch || "");
    const stack = opts.stackToMatch ? needle(opts.stackToMatch) : null;
    return test && ((d) => test(d) && (!stack || stack(new Error().stack || "")));
  }

  /** Rewrite the text of matching fetch() responses. */
  function editFetch(opts, edit) {
    const test = requestFilter(opts);
    if (!test) return;
    wrap(win, "fetch", (original) => function (input, init = {}) {
      const promise = original.apply(this, arguments);
      let details = {};
      try {
        const req = input instanceof Request ? input : null;
        details = { url: req ? req.url : String(input), method: (init?.method || req?.method || "GET").toUpperCase() };
      } catch {}
      if (!test(details)) return promise;
      return promise.then((res) => /^(?:video|audio|image|font)\/|octet-stream/.test(res.headers.get("content-type") || "") ? res : res.clone().text().then((text) => {
        const out = edit(text);
        if (out === text) return res;
        const copy = new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
        for (const k of ["url", "type", "redirected"]) defineProperty(copy, k, { value: res[k] });
        return copy;
      }, () => res));
    });
  }

  /**
   * Rewrite the text (or JSON) of matching XMLHttpRequest responses, as uBO does: a subclass whose
   * response / responseText getters return the edited body (cached until the body grows).
   */
  function editXhr(opts, edit) {
    const test = requestFilter(opts);
    if (!test) return;
    const state = new WeakMap(); // xhr → { inner, out }
    const Base = win.XMLHttpRequest;
    win.XMLHttpRequest = class XMLHttpRequest extends Base {
      open(method, url, ...rest) {
        if (test({ url: String(url), method: String(method).toUpperCase() })) state.set(this, {});
        else state.delete(this);
        return super.open(method, url, ...rest);
      }
      get response() {
        const inner = super.response;
        const m = state.get(this);
        if (!m) return inner;
        if (m.inner === inner && "out" in m) return m.out;
        m.inner = inner;
        m.out = inner;
        if (typeof inner === "string") m.out = edit(inner);
        else if (this.responseType === "json" && isObj(inner)) {
          try {
            const before = nativeStringify(inner);
            const after = edit(before);
            if (after !== before) m.out = nativeParse(after);
          } catch {}
        }
        return m.out;
      }
      get responseText() {
        const r = this.response;
        return typeof r === "string" ? r : super.responseText;
      }
    };
  }

  /** Edit argument `pos` of calls to `chain` (e.g. JSON.stringify) with a jsonq edit; a copy is edited. */
  function editInbound(chain, pos, edit) {
    const dot = chain.lastIndexOf(".");
    const at = Number(pos);
    if (!edit || !Number.isInteger(at)) return;
    let owner = win;
    if (dot > 0) for (const part of chain.slice(0, dot).split(".")) owner = owner?.[part];
    if (!owner) return;
    const parse = nativeParse;
    const stringify = nativeStringify;
    wrap(owner, chain.slice(dot + 1), (original) => function (...args) {
      const k = at < 0 ? args.length + at : at;
      if (isObj(args[k])) {
        try {
          let copy;
          try {
            copy = structuredClone(args[k]);
          } catch {
            copy = parse(stringify(args[k])); // objects with functions in them
          }
          const out = edit(copy);
          if (out.changed) args[k] = out.obj;
        } catch {}
      }
      return original.apply(this, args);
    });
  }

  // ------------------------------------------------------------------ scriptlets

  const S = {
    "set-constant"(chain, raw) {
      if (!chain) return;
      const value = constant(raw);
      if (value === NONE) return;
      onChain(chain, (owner, prop) => trapProperty(owner, prop, { get: () => value }));
    },

    "abort-on-property-read"(chain) {
      if (chain) onChain(chain, (owner, prop) => trapProperty(owner, prop, { get: abort }));
    },

    "abort-on-property-write"(chain) {
      if (chain) onChain(chain, (owner, prop) => trapProperty(owner, prop, { set: abort }));
    },

    "abort-current-script"(chain, text, context) {
      if (!chain) return;
      const match = needle(text);
      const ctx = needle(context);
      const check = () => {
        const s = document.currentScript;
        if (!(s instanceof HTMLScriptElement)) return;
        const source = s.src || s.textContent;
        if (match(source) && ctx(source)) abort();
      };
      onChain(chain, (owner, prop) => trapProperty(owner, prop, { get: (v) => (check(), v), set: check }));
    },

    "abort-on-stack-trace"(chain, text) {
      if (!chain) return;
      const match = needle(text);
      const check = () => match(new Error().stack || "") && abort();
      onChain(chain, (owner, prop) => trapProperty(owner, prop, { get: (v) => (check(), v), set: check }));
    },

    "json-prune"(remove = "", required = "", stack = "") {
      const prune = pruner(remove, required);
      const fromStack = stack ? needle(stack) : null;
      if (!prune) return;
      const apply = (obj) => (!fromStack || fromStack(new Error().stack || "") ? prune(obj).obj : obj);
      wrap(JSON, "parse", (parse) => function (...args) {
        return apply(parse.apply(this, args));
      });
      wrap(win.Response.prototype, "json", (json) => function (...args) {
        return json.apply(this, args).then(apply);
      });
    },

    // PrivaBlock's own: prune a page variable when the page assigns it (YouTube's `var ytInitialData = {…}`,
    // an object literal that never passes through JSON.parse).
    "json-prune-var"(chain = "", remove = "", required = "") {
      const prune = pruner(remove, required);
      if (chain && prune) onChain(chain, (owner, prop) => {
        prune(owner[prop]);
        trapProperty(owner, prop, { set: (v) => prune(v) });
      });
    },

    // uBO: setting innerHTML of an element matching `selector` ("" / "*" any) to text matching `text` is ignored.
    "prevent-innerHTML"(selector = "", text = "") {
      const match = needle(text);
      const proto = win.Element.prototype;
      const desc = getOwnPropertyDescriptor(proto, "innerHTML");
      if (!desc?.set) return;
      defineProperty(proto, "innerHTML", {
        ...desc,
        set(value) {
          let hit = false;
          try {
            hit = (!selector || selector === "*" || this.matches(selector)) && match(value);
          } catch {}
          if (!hit) desc.set.call(this, value);
        },
      });
    },

    "json-prune-fetch-response"(remove = "", required = "", ...rest) {
      const prune = pruner(remove, required);
      if (prune) editFetch(varargs(rest), jsonText((obj) => prune(obj)));
    },

    "json-prune-xhr-response"(remove = "", required = "", ...rest) {
      const prune = pruner(remove, required);
      if (prune) editXhr(varargs(rest), jsonText((obj) => prune(obj)));
    },

    "json-edit"(query = "") {
      const edit = jsonq(query, false);
      if (edit) wrap(JSON, "parse", (parse) => function (...args) {
        return edit(parse.apply(this, args)).obj;
      });
    },

    "json-edit-fetch-response"(query = "", ...rest) {
      const edit = jsonq(query, false);
      if (edit) editFetch(varargs(rest), jsonText(edit));
    },

    "json-edit-xhr-response"(query = "", ...rest) {
      const edit = jsonq(query, false);
      if (edit) editXhr(varargs(rest), jsonText(edit));
    },

    "trusted-json-edit"(query = "") {
      const edit = jsonq(query, true);
      if (edit) wrap(JSON, "parse", (parse) => function (...args) {
        return edit(parse.apply(this, args)).obj;
      });
    },

    "trusted-json-edit-fetch-response"(query = "", ...rest) {
      const edit = jsonq(query, true);
      if (edit) editFetch(varargs(rest), jsonText(edit));
    },

    "trusted-json-edit-xhr-response"(query = "", ...rest) {
      const edit = jsonq(query, true);
      if (edit) editXhr(varargs(rest), jsonText(edit));
    },

    "edit-inbound-object"(chain = "", pos = "", query = "") {
      editInbound(chain, pos, jsonq(query, false));
    },

    "trusted-edit-inbound-object"(chain = "", pos = "", query = "") {
      editInbound(chain, pos, jsonq(query, true));
    },

    "trusted-replace-fetch-response"(find = "", replacement = "", props = "", ...rest) {
      const swap = replacer(find, replacement, varargs(rest));
      if (swap) editFetch({ propsToMatch: props }, swap);
    },

    "trusted-replace-xhr-response"(find = "", replacement = "", props = "", ...rest) {
      const swap = replacer(find, replacement, varargs(rest));
      if (swap) editXhr({ propsToMatch: props }, swap);
    },

    // Code in an iframe the page adds would run without these scriptlets: give it the parent's
    // `targetProp` (e.g. fetch), or the parent window itself.
    "trusted-prevent-dom-bypass"(methodPath = "", targetProp = "") {
      const dot = methodPath.lastIndexOf(".");
      if (dot < 0) return;
      let owner = win;
      for (const part of methodPath.slice(0, dot).split(".")) owner = owner?.[part];
      if (!owner) return;
      const fix = (node) => {
        const frames = node instanceof win.HTMLIFrameElement ? [node] : node?.querySelectorAll ? [...node.querySelectorAll("iframe")] : [];
        for (const frame of frames) {
          try {
            if (targetProp) {
              const w = frame.contentWindow;
              if (w && w[targetProp] !== win[targetProp]) w[targetProp] = win[targetProp];
            } else defineProperty(frame, "contentWindow", { get: () => win, configurable: true });
          } catch {}
        }
      };
      wrap(owner, methodPath.slice(dot + 1), (original) => function (...args) {
        const out = original.apply(this, args);
        for (const a of args) fix(a);
        return out;
      });
    },

    "replace-node-text"(nodeName = "", find = "", replacement = "", ...rest) {
      const name = nodeName.toLowerCase();
      // as uBO: a plain string is matched everywhere (flags gms), a /regex/ as its own flags say
      const re = !find ? /^[\s\S]*$/ : /^\/.+\/[gimsu]*$/.test(find) ? replacePattern(find) : new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gms");
      if (!name || !re) return;
      const opts = varargs(rest);
      const includes = opts.includes || opts.condition ? needle(opts.includes || opts.condition) : null;
      const excludes = opts.excludes ? needle(opts.excludes) : null;
      let left = Number(opts.sedCount) || Infinity;
      const edit = (node) => {
        if (!node || node.nodeName.toLowerCase() !== name || left <= 0) return;
        const text = node.textContent;
        if (!text || (includes && !includes(text)) || (excludes && excludes(text))) return;
        const out = text.replace(re, replacement);
        if (out === text) return;
        try {
          setText(node, out);
        } catch {
          return;
        }
        if (--left <= 0) observer.disconnect();
      };
      // Mutation records arrive before a parser-inserted script runs; its text may come as a later child.
      const observer = new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) edit(n.nodeType === 3 && name !== "#text" ? n.parentNode : n);
      });
      observer.observe(document, { childList: true, subtree: true });
      const walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
      while (walker.nextNode()) edit(walker.currentNode);
      if (opts.stay) return;
      const quit = () => setTimeout(() => observer.disconnect(), Number(opts.quitAfter) || 0);
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", quit, { once: true });
      else quit();
    },

    "no-setTimeout-if"(text, delay) {
      const match = needle(text);
      const when = delayMatch(delay);
      wrap(win, "setTimeout", (original) => function (fn, ms, ...rest) {
        if (match(fn) && when(ms)) return original.call(this, () => {}, ms);
        return original.call(this, fn, ms, ...rest);
      });
    },

    "no-setInterval-if"(text, delay) {
      const match = needle(text);
      const when = delayMatch(delay);
      wrap(win, "setInterval", (original) => function (fn, ms, ...rest) {
        if (match(fn) && when(ms)) return original.call(this, () => {}, ms);
        return original.call(this, fn, ms, ...rest);
      });
    },

    "adjust-setTimeout"(text, delay = "1000", boost = "0.05") {
      adjustTimer("setTimeout", text, delay, boost);
    },

    "adjust-setInterval"(text, delay = "1000", boost = "0.05") {
      adjustTimer("setInterval", text, delay, boost);
    },

    "addEventListener-defuser"(type, text) {
      const typeMatch = needle(type);
      const match = needle(text);
      wrap(win.EventTarget.prototype, "addEventListener", (original) => function (t, handler, ...rest) {
        if (typeMatch(t) && match(handler)) return undefined;
        return original.call(this, t, handler, ...rest);
      });
    },

    "no-window-open-if"(text) {
      const match = needle(text);
      // A stand-in window: pages that check the result of window.open keep working.
      const decoy = () => new Proxy({}, {
        get: (_, p) => (p === "closed" ? false : p === "document" ? document.implementation.createHTMLDocument("") : function () {}),
        set: () => true,
      });
      wrap(win, "open", (original) => function (url, ...rest) {
        if (match(url ?? "")) return decoy();
        return original.call(this, url, ...rest);
      });
    },

    "no-fetch-if"(props = "", body = "") {
      fakeFetch(props, fakeBody(body, false));
    },

    "no-xhr-if"(props = "") {
      const test = requestTest(props);
      if (!test) return;
      const blocked = new WeakSet();
      const proto = win.XMLHttpRequest.prototype;
      wrap(proto, "open", (original) => function (method, url, ...rest) {
        if (test({ url: String(url), method: String(method).toUpperCase() })) blocked.add(this);
        return original.call(this, method, url, ...rest);
      });
      wrap(proto, "send", (original) => function (...args) {
        if (!blocked.has(this)) return original.apply(this, args);
        // Finish as an empty 200 without touching the network.
        for (const [k, v] of [["readyState", 4], ["status", 200], ["statusText", "OK"], ["response", ""], ["responseText", ""]]) {
          try {
            defineProperty(this, k, { value: v, configurable: true });
          } catch {}
        }
        setTimeout(() => {
          for (const type of ["readystatechange", "load", "loadend"]) this.dispatchEvent(new Event(type));
        }, 1);
      });
    },

    "noeval-if"(text) {
      const match = needle(text);
      wrap(win, "eval", (original) => function (code) {
        if (match(code)) return undefined;
        return original.call(this, code);
      });
    },

    noeval() {
      wrap(win, "eval", () => function () {});
    },

    // BlockAdBlock arrives obfuscated, run through eval or a string setTimeout: such code with enough of
    // BlockAdBlock's tell-tale pieces is not run.
    "prevent-bab"() {
      const tells = [
        ["blockadblock"], ["babasbm"], [/getItem\(['"]babn['"]\)/],
        ["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", "String.fromCharCode", "charAt", "AdBlock", "DOMContentLoaded", "getElementById", "sessionStorage", "localStorage", "clientWidth", "Math.random", "<<2|"],
      ];
      const isBab = (code) => typeof code === "string" && tells.some((group) => group.filter((t) => (t instanceof RegExp ? t.test(code) : code.includes(t))).length / group.length >= 0.8);
      const cleanUp = () => {
        document.body?.style.removeProperty("visibility");
        document.getElementById("babasbmsgx")?.remove();
      };
      wrap(win, "eval", (original) => function (code) {
        if (isBab(code)) return cleanUp();
        return original.call(this, code);
      });
      wrap(win, "setTimeout", (original) => function (fn, ...rest) {
        if (typeof fn === "string" && (isBab(fn) || /\.bab_elementid.$/.test(fn))) fn = () => {};
        return original.call(this, fn, ...rest);
      });
    },

    // FuckAdBlock / BlockAdBlock 3.2 objects that always report "no blocker" (as redirects/fuckadblock.js).
    "prevent-fab"() {
      function Detector() {}
      const p = Detector.prototype;
      p.onDetected = function () {
        return this;
      };
      p.onNotDetected = function (fn) {
        if (typeof fn === "function") setTimeout(fn, 1);
        return this;
      };
      p.on = function (detected, fn) {
        return detected ? this : this.onNotDetected(fn);
      };
      p.check = () => true;
      p.emitEvent = p.setOption = function () {
        return this;
      };
      p.clearEvent = () => {};
      for (const name of ["FuckAdBlock", "BlockAdBlock", "SniffAdBlock"]) trapProperty(win, name, { get: () => Detector });
      for (const name of ["fuckAdBlock", "blockAdBlock", "sniffAdBlock"]) {
        const instance = new Detector();
        trapProperty(win, name, { get: () => instance });
      }
    },

    // The Google IMA SDK stand-in (every ad request answered "no ads"), for pages whose player needs the
    // SDK that the lists block. Its body is src/redirects/google-ima.js, put here by tools/build.mjs.
    "google-ima"() {}, // @inline redirects/google-ima.js

    // Pages that wait for PopAds to load before showing anything get a PopAds that has "loaded".
    "popads-dummy"() {
      trapProperty(win, "PopAds", { get: () => ({}) });
      trapProperty(win, "popns", { get: () => "PopAds" });
    },

    nowebrtc() {
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
        if (typeof win[name] !== "function") continue;
        const Fake = function () {};
        for (const m of ["close", "createDataChannel", "createOffer", "setRemoteDescription", "addIceCandidate", "addEventListener", "removeEventListener"]) {
          Fake.prototype[m] = () => (m.startsWith("create") || m.startsWith("set") || m.startsWith("add") ? Promise.resolve() : undefined);
        }
        win[name] = Fake;
      }
    },

    "remove-attr"(attrs = "", selector = "") {
      const names = attrs.split(/\s*\|\s*/).filter((a) => /^[\w-]+$/.test(a));
      if (!names.length) return;
      const sel = selector || names.map((a) => `[${a}]`).join(",");
      watchDom(() => {
        for (const el of document.querySelectorAll(sel)) for (const a of names) el.removeAttribute(a);
      }, true);
    },

    "remove-class"(classes = "", selector = "") {
      const names = classes.split(/\s*\|\s*/).filter((c) => /^[\w-]+$/.test(c));
      if (!names.length) return;
      const sel = selector || names.map((c) => `.${CSS.escape(c)}`).join(",");
      watchDom(() => {
        for (const el of document.querySelectorAll(sel)) el.classList.remove(...names);
      }, true);
    },

    "remove-node-text"(nodeName = "", text = "") {
      const name = nodeName.toLowerCase();
      const match = needle(text);
      if (!name || !text) return;
      const clean = (node) => {
        if (node.nodeName.toLowerCase() === name && match(node.textContent)) setText(node, "");
      };
      // Mutation records arrive before a parser-inserted script runs, so its text can be emptied first.
      new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) clean(n);
      }).observe(document, { childList: true, subtree: true });
      const walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
      while (walker.nextNode()) clean(walker.currentNode);
    },

    "set-cookie"(name = "", value = "", path = "") {
      if (/^[\w.-]+$/.test(name) && STORE_VALUES.test(value)) writeCookie(name, encodeURIComponent(value), { path });
    },

    "set-cookie-reload"(name = "", value = "", path = "") {
      if (/^[\w.-]+$/.test(name) && STORE_VALUES.test(value) && writeCookie(name, encodeURIComponent(value), { path })) reloadIfStuck(name);
    },

    "trusted-set-cookie"(name = "", value = "", expires = "", path = "", ...rest) {
      trustedCookie(name, value, expires, path, rest);
    },

    "trusted-set-cookie-reload"(name = "", value = "", expires = "", path = "", ...rest) {
      if (trustedCookie(name, value, expires, path, rest)) reloadIfStuck(name);
    },

    "set-attr"(selector = "", attr = "", value = "") {
      setAttr(selector, attr, value, false);
    },

    "trusted-set-attr"(selector = "", attr = "", value = "") {
      setAttr(selector, attr, value, true);
    },

    // Links that pass through a redirector get their real destination back: from the link text, an
    // attribute ("[data-url]"), or urlskip steps over the href ("?u -base64").
    "href-sanitizer"(selector = "", source = "") {
      if (!selector) return;
      const from = source || "text";
      const extract = (a) => {
        if (/^\[.*\]$/.test(from)) return a.getAttribute(from.slice(1, -1).trim()) || "";
        if (from === "text") return a.textContent.replace(/^[^\x21-\x7e]+|[^\x21-\x7e]+$/g, "");
        return urlSkip(a.href, from.replace(/(\S)\?/g, "$1 ?").split(/\s+/).filter(Boolean)) || "";
      };
      const valid = (text) => {
        if (!text || /[\x00-\x20\x7f]/.test(text)) return "";
        try {
          const u = new URL(text, document.location.href);
          return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
        } catch {
          return "";
        }
      };
      watchDom(() => {
        for (const a of document.querySelectorAll(selector)) {
          if (a.localName !== "a" || !a.hasAttribute("href")) continue;
          const to = valid(extract(a));
          if (to && to !== a.getAttribute("href")) a.setAttribute("href", to);
        }
      });
    },

    // Calls to `chain` get argument `pos` (or `this`) replaced: a constant, json:<value>, or repl:/re/to/flags.
    // uBO: calls of a native method whose arguments fit `signature` ("a|/re/|{\"prop\":\"v\"}") fail ("abort")
    // or do nothing ("prevent"). Defeats anti-adblock code that probes the page through these methods.
    "trusted-suppress-native-method"(chain = "", signature = "", how = "abort", stack = "") {
      const target = owned(chain);
      if (!target || !signature) return;
      const fromStack = stack ? needle(stack) : null;
      const checks = signature.split("|").map((part) => {
        if (/^\/.+\/[imsu]*$/.test(part)) {
          const re = pattern(part);
          return (v) => re.test(String(v));
        }
        if (part.startsWith("{")) {
          let props;
          try {
            props = nativeParse(part);
          } catch {
            return () => false;
          }
          return (v) => isObj(v) && Object.entries(props).every(([k, want]) => (typeof want === "string" && /^\/.+\/[imsu]*$/.test(want) ? pattern(want).test(String(v[k])) : v[k] === want));
        }
        const value = constant(part);
        return value === NONE ? (v) => v === part : (v) => v === value;
      });
      wrap(target.owner, target.name, (original) => function (...args) {
        const hit = checks.every((check, i) => check(args[i])) && (!fromStack || fromStack(new Error().stack || ""));
        if (!hit) return original.apply(this, args);
        if (how === "abort") abort();
        if (how === "prevent") return undefined;
        return original.apply(this, args);
      });
    },

    // uBO: a method called on an element that matches `selector` does nothing (or throws, "throw"):
    // e.g. HTMLAnchorElement.prototype.click on a[target="_blank"], the scripted pop-under click.
    "trusted-override-element-method"(chain = "", selector = "", disposition = "") {
      const target = owned(chain);
      if (!target || !selector) return;
      const value = disposition && disposition !== "throw" ? constant(disposition) : undefined;
      wrap(target.owner, target.name, (original) => function (...args) {
        let hit = false;
        try {
          hit = this instanceof win.Element && this.matches(selector);
        } catch {}
        if (!hit) return original.apply(this, args);
        if (disposition === "throw") abort();
        return value === NONE ? undefined : value;
      });
    },

    // uBO: put the given HTML into the element `selector` picks (stand-in ad markup anti-adblock code looks
    // for); removed again after `duration` ms when one is given.
    "trusted-create-html"(selector = "", html = "", duration = "") {
      if (!selector || !html) return;
      const run = () => {
        let parent;
        try {
          parent = document.querySelector(selector);
        } catch {
          return;
        }
        if (!parent) return;
        const doc = new win.DOMParser().parseFromString(policy0(`<body>${html}`), "text/html");
        const added = [...doc.body.childNodes].map((n) => document.adoptNode(n));
        parent.append(...added);
        const ms = Number(duration);
        if (ms > 0) setTimeout(() => added.forEach((n) => n.remove()), ms);
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
      else run();
    },

    "trusted-replace-argument"(chain = "", pos = "", raw = "", ...rest) {
      const { condition = "" } = varargs(rest);
      const at = pos === "this" ? pos : Number(pos);
      const target = owned(chain);
      if (!target || (at !== "this" && !Number.isInteger(at))) return;
      let value;
      let repl = null;
      if (raw.startsWith("repl:")) {
        repl = replArg(raw.slice(5));
        if (!repl) return;
      } else if (raw.startsWith("json:")) {
        try {
          value = nativeParse(raw.slice(5));
        } catch {
          return;
        }
      } else if (raw.startsWith("{")) {
        try {
          value = nativeParse(raw).value; // older form: {"value": …}
        } catch {
          return;
        }
      } else {
        value = constant(raw);
        if (value === NONE) return;
      }
      const match = condition ? needle(condition) : () => true;
      wrap(target.owner, target.name, (original) => function (...args) {
        const k = at === "this" ? -1 : at < 0 ? args.length + at : at;
        const current = k < 0 ? this : args[k];
        if (!match(current)) return original.apply(this, args);
        const next = repl ? String(current).replace(repl.re, repl.to) : value;
        if (k < 0) return original.apply(next, args);
        args[k] = next;
        return original.apply(this, args);
      });
    },

    // The string `chain` returns has `find` replaced (once for plain text, as the flags say for /re/).
    "trusted-replace-outbound-text"(chain = "", find = "", replacement = "", ...rest) {
      const { condition = "", encoding = "" } = varargs(rest);
      const target = owned(chain);
      const re = replacePattern(find);
      if (!target || re === null || encoding) return; // base64-encoded outputs: not supported
      const gate = condition ? needle(condition) : null;
      wrap(target.owner, target.name, (original) => function (...args) {
        const out = original.apply(this, args);
        if (typeof out !== "string" || (gate && !gate(out))) return out;
        return out.replace(re, replacement);
      });
    },

    // HLS playlists: lines matching `find` go, with the #EXTINF line that belongs to a matching segment URL.
    "m3u-prune"(find = "", url = "") {
      const m = /^\/(.+)\/([imsu]*)$/.exec(find);
      let re;
      try {
        re = m ? new RegExp(m[1], m[2]) : new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      } catch {
        return;
      }
      if (!find) return;
      const multiline = re.flags.includes("s") || /\\n|\[\\s\\S\]/.test(re.source);
      const prune = (text) => {
        if (!/^\s*#EXTM3U/.test(text)) return text;
        if (multiline) {
          // a match that spans lines takes the whole lines it touches, and the #EXTINF line above them
          const all = new RegExp(re.source, `${re.flags.replace("g", "")}g`);
          let out = "";
          let last = 0;
          for (const hit of text.matchAll(all)) {
            if (!hit[0]) break;
            let start = text.lastIndexOf("\n", hit.index - 1) + 1;
            const above = text.lastIndexOf("\n", start - 2) + 1;
            if (start > 0 && text.startsWith("#EXTINF", above)) start = above;
            const nl = text.indexOf("\n", hit.index + hit[0].length - 1);
            if (start < last) continue;
            out += text.slice(last, start);
            last = nl < 0 ? text.length : nl + 1;
          }
          return out + text.slice(last);
        }
        const out = [];
        const lines = text.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!re.test(line)) {
            out.push(line);
            continue;
          }
          if (line.startsWith("#EXTINF") && lines[i + 1] && !lines[i + 1].startsWith("#")) i++;
          else if (!line.startsWith("#") && out.length && out[out.length - 1].startsWith("#EXTINF")) out.pop();
        }
        return out.join("\n");
      };
      editFetch({ propsToMatch: url }, prune);
      editXhr({ propsToMatch: url }, prune);
    },

    // XML responses (VAST, VMAP, DASH manifests): nodes matching a CSS selector or xpath(…) are removed.
    "xml-prune"(selector = "", check = "", url = "") {
      if (!selector) return;
      const xp = /^xpath\(([\s\S]+)\)$/.exec(selector);
      const prune = (text) => {
        if (!/^\s*</.test(text)) return text;
        try {
          const doc = new win.DOMParser().parseFromString(text, "text/xml");
          if (doc.querySelector("parsererror") || (check && !doc.querySelector(check))) return text;
          const nodes = [];
          if (xp) {
            const r = doc.evaluate(xp[1], doc, null, win.XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let i = 0; i < r.snapshotLength; i++) nodes.push(r.snapshotItem(i));
          } else nodes.push(...doc.querySelectorAll(selector));
          if (!nodes.length) return text;
          for (const n of nodes) {
            if (n.nodeType === 2) n.ownerElement?.removeAttribute(n.name);
            else n.remove();
          }
          return new win.XMLSerializer().serializeToString(doc);
        } catch {
          return text;
        }
      };
      editFetch({ propsToMatch: url }, prune);
      editXhr({ propsToMatch: url }, prune);
    },

    // <meta http-equiv="refresh"> redirects: the page stops just before the refresh fires.
    "prevent-refresh"(delay = "") {
      const defuse = () => {
        const meta = document.querySelector('meta[http-equiv="refresh" i][content]');
        if (!meta) return;
        const s = delay !== "" ? Number(delay) : parseFloat(meta.getAttribute("content"));
        setTimeout(() => win.stop(), Math.max(0, (Number.isFinite(s) ? s : 0) * 1000 - 100));
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", defuse, { once: true });
      else defuse();
    },

    "no-requestAnimationFrame-if"(text = "") {
      const match = needle(text);
      wrap(win, "requestAnimationFrame", (original) => function (fn, ...rest) {
        return original.call(this, match(fn) ? () => {} : fn, ...rest);
      });
    },

    "trusted-prevent-fetch"(props = "", body = "", init = "") {
      let headers;
      try {
        headers = init ? nativeParse(init).headers : undefined;
      } catch {
        return;
      }
      fakeFetch(props, fakeBody(body, true), headers);
    },

    "remove-cookie"(text) {
      const match = needle(text);
      const remove = () => {
        for (const c of document.cookie.split(/;\s*/)) {
          const name = c.slice(0, c.indexOf("=") >>> 0);
          if (!name || !match(name)) continue;
          const expire = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
          document.cookie = expire;
          document.cookie = `${expire}; path=/`;
          for (let d = location.hostname; d.includes("."); d = d.slice(d.indexOf(".") + 1)) document.cookie = `${expire}; path=/; domain=.${d}`;
        }
      };
      remove();
      win.addEventListener("beforeunload", remove);
      document.addEventListener("visibilitychange", remove);
    },

    "set-local-storage-item"(key, value) {
      setStorage("localStorage", key, value);
    },

    "set-session-storage-item"(key, value) {
      setStorage("sessionStorage", key, value);
    },
  };

  function adjustTimer(name, text, delay, boost) {
    const match = needle(text);
    const when = delayMatch(delay === "*" ? "" : delay);
    const factor = Math.min(50, Math.max(0.001, Number(boost) || 0.05));
    wrap(win, name, (original) => function (fn, ms, ...rest) {
      if (match(fn) && when(ms)) ms = Math.round((Number(ms) || 0) * factor);
      return original.call(this, fn, ms, ...rest);
    });
  }

  /** "url:x method:POST" (or a bare pattern for the URL) → a test of { url, method }; null if malformed. */
  function requestTest(props) {
    if (!props || props === "*") return () => true;
    const tests = [];
    for (const part of props.split(/\s+(?=\w+:)/)) {
      const m = /^(url|method):([\s\S]*)$/.exec(part);
      if (m) tests.push([m[1], needle(m[2])]);
      else if (/^\w+:/.test(part)) return null; // a request property PrivaBlock doesn't know
      else tests.push(["url", needle(part)]);
    }
    return (d) => tests.every(([k, t]) => t(d[k] ?? ""));
  }

  function setStorage(area, key, value = "") {
    if (!key) return;
    try {
      if (value === "$remove$") {
        // "/re/" removes every matching key (as uBO)
        const re = /^\/(.+)\/([imsu]*)$/.exec(key);
        if (!re) return win[area].removeItem(key);
        const match = new RegExp(re[1], re[2]);
        for (const k of Object.keys(win[area])) if (match.test(k)) win[area].removeItem(k);
      }
      else if (value === "emptyArr" || value === "emptyObj") win[area].setItem(key, value === "emptyArr" ? "[]" : "{}");
      else if (STORE_VALUES.test(value) || ["undefined", "null"].includes(value)) win[area].setItem(key, value);
    } catch {}
  }

  /** A no-fetch-if response body: the uBO keywords, "length:n" (or n-m) filler, or (trusted) any text. */
  function fakeBody(body, trusted) {
    const words = { "": "", emptyObj: "{}", emptyArr: "[]", emptyStr: "", true: "true", false: "false" };
    if (body in words) return words[body];
    const len = /^length:(\d+)(?:-(\d+))?$/.exec(body);
    if (len) {
      const min = Number(len[1]);
      const max = Math.max(min, Number(len[2] || min));
      return "x".repeat(Math.min(500000, min + Math.floor(Math.random() * (max - min + 1))));
    }
    return trusted ? body : "";
  }

  /** Answer matching fetch() calls with `text`, without touching the network. */
  function fakeFetch(props, text, headers) {
    const test = requestTest(props);
    if (!test) return;
    wrap(win, "fetch", (original) => function (input, init = {}) {
      let details = {};
      try {
        const req = input instanceof Request ? input : null;
        details = { url: req ? req.url : String(input), method: (init?.method || req?.method || "GET").toUpperCase() };
      } catch {}
      if (test(details)) return Promise.resolve(new Response(text, { status: 200, statusText: "OK", headers }));
      return original.apply(this, arguments);
    });
  }

  /** "a.b.c" → { owner: a.b, name: "c" } as it is now, or null. */
  function owned(chain) {
    const parts = String(chain).split(".");
    const name = parts.pop();
    let owner = win;
    for (const p of parts) owner = owner?.[p];
    return name && (typeof owner === "object" || typeof owner === "function") && owner ? { owner, name } : null;
  }

  /** "/re/to/flags" ("\/" inside) → { re, to }, or null. */
  function replArg(text) {
    const m = /^\/((?:\\\/|[^/])+)\/((?:\\\/|[^/])*)\/([gimsu]*)$/.exec(text);
    if (!m) return null;
    try {
      return { re: new RegExp(m[1].replace(/\\\//g, "/"), m[3]), to: m[2].replace(/\\\//g, "/") };
    } catch {
      return null;
    }
  }

  /** The current value of cookie `name`, or null. */
  function readCookie(name) {
    for (const c of document.cookie.split(/;\s*/)) if (c.slice(0, c.indexOf("=") >>> 0) === name) return c.slice(name.length + 1);
    return null;
  }

  /** Write a cookie unless it already has that value; true when written. */
  function writeCookie(name, value, { path = "", expires = "max-age=31536000", domain = "" } = {}) {
    if (readCookie(name) === value) return false;
    const where = path === "none" ? "" : `; path=${!path || path === "/" ? "/" : path}`;
    document.cookie = `${name}=${value}${where}${expires ? `; ${expires}` : ""}${domain ? `; domain=${domain}` : ""}; SameSite=Lax`;
    return true;
  }

  /** trusted-set-cookie: any value ($now$, $currentDate$, $currentISODate$), expiry in seconds / 1day / 1year. */
  function trustedCookie(name, value, expires, path, rest) {
    if (!/^[^\s;=,]+$/.test(name) || /[;\r\n]/.test(value)) return false;
    const v = value === "$now$" ? String(Date.now()) : value === "$currentDate$" ? new Date().toUTCString() : value === "$currentISODate$" ? new Date().toISOString() : value;
    const secs = expires === "1day" ? 86400 : expires === "1year" ? 31536000 : Number(expires);
    const { domain = "" } = varargs(rest);
    const host = location.hostname;
    if (domain && !(host === domain.replace(/^\./, "") || host.endsWith(domain.startsWith(".") ? domain : `.${domain}`))) return false;
    return writeCookie(name, v, { path, domain, expires: expires === "" ? "" : Number.isFinite(secs) ? `max-age=${secs}` : "" });
  }

  /** After a *-reload cookie write: reload once the cookie really holds (a refused cookie would loop). */
  function reloadIfStuck(name) {
    if (readCookie(name) !== null) location.reload();
  }

  /** set-attr: safe values only (empty, true/false, small integers, or "[other-attr]" to copy); trusted any. */
  function setAttr(selector, attr, value, trusted) {
    if (!selector || !/^[\w-]+$/.test(attr) || /^on/i.test(attr)) return;
    const copy = /^\[([\w-]+)\]$/.exec(value)?.[1];
    if (!trusted && !copy && !/^(?:|true|false|-?\d{1,5})$/.test(value)) return;
    watchDom(() => {
      for (const el of document.querySelectorAll(selector)) {
        const v = copy ? el.getAttribute(copy) : value;
        if (v !== null && el.getAttribute(attr) !== v) el.setAttribute(attr, v);
      }
    }, true);
  }

  // Copy of src/core/urlskip.js (this file can't import); keep both in step.
  function urlSkip(url, steps) {
    let out = url;
    try {
      for (const step of steps) {
        if (step === "#") {
          const at = out.indexOf("#");
          out = at < 0 ? "" : out.slice(at + 1);
        } else if (step === "+https") {
          const rest = out.replace(/^https?:\/\//, "");
          if (/^[\w-]+:\/\//.test(rest)) return undefined;
          out = `https://${rest}`;
        } else if (step === "-base64") out = atob(out);
        else if (step === "-safebase64") out = atob(out.replace(/-/g, "+").replace(/_/g, "/"));
        else if (step === "-uricomponent") out = decodeURIComponent(out);
        else if (step === "-blocked") continue;
        else if (step.startsWith("?") && step.length > 1) {
          const value = new URL(out).searchParams.get(step.slice(1));
          if (value === null) return undefined;
          out = value.replace(/ /g, "%20");
        } else if (/^&\d+$/.test(step)) {
          const name = [...new URL(out).searchParams.keys()][Number(step.slice(1)) - 1];
          if (name === undefined) return undefined;
          out = name;
        } else if (step.length > 2 && step.startsWith("/") && step.endsWith("/")) {
          const m = new RegExp(step.slice(1, -1)).exec(out);
          if (!m || m[1] === undefined) return undefined;
          out = m[1];
        } else return undefined;
      }
      const { protocol } = new URL(out);
      return protocol === "https:" || protocol === "http:" ? out : undefined;
    } catch {
      return undefined;
    }
  }

  // ------------------------------------------------------------------ calls from the isolated world

  function take() {
    const raw = root.getAttribute(ATTR);
    if (raw === null) return;
    root.removeAttribute(ATTR);
    let calls = [];
    try {
      calls = JSON.parse(raw);
    } catch {}
    for (const call of Array.isArray(calls) ? calls : []) {
      const key = JSON.stringify(call);
      if (ran.has(key) || !Array.isArray(call) || !S[call[0]]) continue;
      ran.add(key);
      try {
        S[call[0]](...call.slice(1).map(String));
      } catch {}
    }
  }
  document.addEventListener("privablock-sl", take);
  take();
})();
