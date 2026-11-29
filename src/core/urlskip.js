// $urlskip / href-sanitizer (uBlock Origin syntax): the real destination hidden inside a redirect link.
// Steps run left to right, each on the previous result:
//   ?name        the value of query parameter `name`
//   &N           the name of the N-th query parameter (1-based)
//   #            everything after the "#"
//   /re/         the first capture group of `re`
//   -base64 -safebase64 -uricomponent   decode
//   +https       force https://
//   -blocked     allow the skip even when the request itself is blocked
// The result must be an http(s) address; anything else gives undefined.
// A copy of this function lives in src/content/scriptlets-main.js (page world, no modules): keep both in step.

/** The destination `url` points to, following `steps`, or undefined. */
export function urlSkip(url, blocked, steps) {
  let out = url;
  let evenIfBlocked = false;
  try {
    for (const step of steps) {
      if (step === "#") {
        const at = out.indexOf("#");
        out = at < 0 ? "" : out.slice(at + 1);
      } else if (step === "+https") {
        const rest = out.replace(/^https?:\/\//, "");
        if (/^[\w-]+:\/\//.test(rest)) return undefined; // another scheme: not ours to force
        out = `https://${rest}`;
      } else if (step === "-base64") out = atob(out);
      else if (step === "-safebase64") out = atob(out.replace(/-/g, "+").replace(/_/g, "/"));
      else if (step === "-uricomponent") out = decodeURIComponent(out);
      else if (step === "-blocked") evenIfBlocked = true;
      else if (step.startsWith("?") && step.length > 1) {
        const value = new URL(out).searchParams.get(step.slice(1));
        if (value === null) return undefined;
        out = value.replace(/ /g, "%20");
      } else if (/^&\d+$/.test(step)) {
        const names = [...new URL(out).searchParams.keys()];
        const name = names[Number(step.slice(1)) - 1];
        if (name === undefined) return undefined;
        out = name;
      } else if (step.length > 2 && step.startsWith("/") && step.endsWith("/")) {
        const m = new RegExp(step.slice(1, -1)).exec(out);
        if (!m || m[1] === undefined) return undefined;
        out = m[1];
      } else return undefined; // unknown step
    }
    const { protocol } = new URL(out);
    if (protocol !== "https:" && protocol !== "http:") return undefined;
    if (blocked && !evenIfBlocked) return undefined;
    return out;
  } catch {
    return undefined;
  }
}

/** The steps of a `$urlskip=` value ("?url -base64"). */
export function urlSkipSteps(value) {
  return String(value).trim().split(/\s+/).filter(Boolean);
}
