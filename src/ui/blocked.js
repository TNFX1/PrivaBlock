// "This site is blocked" page: a visit to a site a list blocks whole lands here (strict blocking).
// Firefox passes the address in the hash; on Chromium the background noted it when the visit was redirected.
import { $, applyI18n, el, send, t } from "./common.js";
import { brandName } from "../core/brands.js";

applyI18n();
// ?fake=paypal: the fake-site warning, not strict blocking
const fake = new URLSearchParams(location.search).get("fake");
const tips = fake ? ["fakeTip1", "fakeTip2", "fakeTip3"] : ["blockedTip1", "blockedTip2"];
$("tips").replaceChildren(...tips.map((key) => el("li", { text: t(key, brandName(fake)) })));
if (fake) {
  document.documentElement.dataset.mode = "fake";
  document.title = $("heading").textContent = t("fakeHeading");
  $("text").textContent = t("fakeText", brandName(fake));
  $("why").hidden = false;
  $("proceed").textContent = t("fakeProceed");
  $("proceed").className = "quiet";
}
let url = decodeURIComponent(location.hash.slice(1));
if (!/^https?:/.test(url)) url = (await send("strictInfo"))?.url || "";
if (/^https?:/.test(url)) {
  $("url").textContent = url;
  $("url").hidden = false;
  $("proceed").hidden = false;
}
$("back").addEventListener("click", () => {
  if (history.length > 1) history.back();
  else window.close();
});
$("proceed").addEventListener("click", async () => {
  const res = await send("strictBypass", { url });
  if (res?.ok) location.replace(url);
});
