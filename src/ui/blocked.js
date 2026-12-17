// "This site is blocked" page: a visit to a site a list blocks whole lands here (strict blocking).
// Firefox passes the address in the hash; on Chromium the background noted it when the visit was redirected.
import { $, applyI18n, send } from "./common.js";

applyI18n();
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
