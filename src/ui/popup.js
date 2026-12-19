import { api, t, applyI18n, send, $, formatNumber } from "./common.js";
import { trackingGrade } from "../core/grade.js";
import { ROW, quillCount, quillShape } from "../core/quills.js";

const SVG = "http://www.w3.org/2000/svg";
// shortcut: a blocked ad or tracker request is counted as ~15 kB not downloaded (scripts are more, pixels
// less); measure real sizes per type if the figure ever needs to be exact.
const BYTES_PER_BLOCK = 15_000;

/** "≈ 340 kB" / "≈ 18 MB" of data the blocked requests would have downloaded. */
function savedData(count) {
  const bytes = count * BYTES_PER_BLOCK;
  const [value, unit] = bytes >= 1e6 ? [bytes / 1e6, "megabyte"] : [bytes / 1e3, "kilobyte"];
  return new Intl.NumberFormat(api.i18n.getUILanguage(), { style: "unit", unit, maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}
const CAPTIONS = { on: "popupCaption", empty: "popupCaptionEmpty", off: "popupCaptionOff", page: "popupCaptionPage", unavailable: "popupUnavailable" };

let stats = null;
let caps = null;
let drawn = null;
let pending = 0; // setSiteEnabled calls in flight
let flips = 0; // bumped on every switch flip, so a refresh that started before it is dropped

function render(s, c) {
  stats = s;
  const state = !s ? "unavailable" : !s.web ? "page" : s.siteDisabled ? "off" : !s.pageBlocked ? "empty" : "on";
  document.body.dataset.state = state;
  $("site").textContent = s?.web ? s.site : t("extName");
  $("siteSwitch").checked = state !== "off";
  $("count").textContent = state === "off" ? t("popupOff") : formatNumber(s?.pageBlocked);
  $("caption").textContent = t(CAPTIONS[state]);
  $("todayRow").hidden = !(s && c?.dailyStats);
  $("picker").hidden = state === "page" || state === "off" || state === "unavailable";
  $("zapper").hidden = $("picker").hidden;
  // "Something broken here": protection off for the site as a trial; the panel asks whether that fixed it.
  const trial = !!s?.web && state === "off" && localStorage.getItem("trial") === s.site;
  $("trial").hidden = !trial;
  $("broken").hidden = $("picker").hidden;
  // "Report": something these lists let through. Only the site goes into the address, never the page.
  $("report").hidden = !s?.web;
  if (s?.web) $("report").href = `https://github.com/TNFX1/PrivaBlock/issues/new?title=${encodeURIComponent(`Not blocked: ${s.site}`)}&body=${encodeURIComponent(`Site: ${s.site}\nWhat was not blocked (an ad, a cookie notice, a pop-up…):\n`)}`;
  if (trial) $("trialReport").href = `https://github.com/TNFX1/PrivaBlock/issues/new?title=${encodeURIComponent(`Broken site: ${s.site}`)}&body=${encodeURIComponent(`Page: ${s.site}\nWhat is broken:\n`)}`;
  $("today").textContent = s?.dailyBlocked ? `${formatNumber(s.dailyBlocked)} · ${t("popupSavedShort", savedData(s.dailyBlocked))}` : formatNumber(s?.dailyBlocked);
  $("saved").hidden = state !== "on";
  if (state === "on") $("saved").textContent = t("popupSaved", savedData(s.pageBlocked));
  // Per-site switches: their own choice, so they show (and hold) also while protection is off.
  $("switches").hidden = !s?.web;
  for (const b of document.querySelectorAll("[data-switch]")) b.setAttribute("aria-pressed", String(!!s?.switches?.[b.dataset.switch]));
  drawQuills(state === "on" ? quillCount(s.pageBlocked) : 0);
  drawCompanies(state === "on" ? s.companies || [] : []);
}

const KINDS = { ads: "kindAds", analytics: "kindAnalytics", social: "kindSocial", chat: "kindChat", comments: "kindComments", video: "kindVideo", other: "kindOther" };
let companiesKey = "";

/** "6 companies: Google, Meta, Yandex +3", opening the full list; nothing when no known company was blocked. */
function drawCompanies(companies) {
  const key = JSON.stringify(companies);
  if (key === companiesKey) return;
  companiesKey = key;
  $("companies").hidden = !companies.length;
  if (!companies.length) {
    $("companyList").hidden = true;
    $("companies").setAttribute("aria-expanded", "false");
    return;
  }
  const names = companies.slice(0, 3).map((c) => c.name).join(", ") + (companies.length > 3 ? ` +${companies.length - 3}` : "");
  $("companiesText").textContent = companies.length === 1 ? t("popupCompaniesOne", names) : t("popupCompanies", companies.length, names);
  const requests = companies.reduce((sum, c) => sum + c.n, 0);
  const grade = trackingGrade(companies.length, requests);
  $("grade").textContent = grade;
  $("grade").dataset.grade = grade;
  $("companies").title = t("popupGradeTitle", grade);
  // why this grade: the two numbers it comes from, above the list
  const why = document.createElement("p");
  why.className = "grade-why";
  why.textContent = t("popupGradeWhy", grade, formatNumber(companies.length), formatNumber(requests));
  $("companyList").replaceChildren(why, ...companies.map((c) => {
    const row = document.createElement("p");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = c.name;
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = t(KINDS[c.kind] || "kindOther");
    const n = document.createElement("b");
    n.textContent = formatNumber(c.n);
    row.append(name, kind, n);
    return row;
  }));
}

function drawQuills(count) {
  if (count === drawn) return;
  drawn = count;
  const w = 300 / ROW;
  const r = (n) => Math.round(n * 10) / 10;
  $("quills").replaceChildren(...Array.from({ length: count }, (_, i) => {
    const { h, lean } = quillShape(i);
    const quill = document.createElementNS(SVG, "polygon");
    quill.setAttribute("points", `${r(i * w + 0.12 * w)},26 ${r(i * w + lean * w)},${26 - h} ${r((i + 1) * w - 0.12 * w)},26`);
    return quill;
  }));
}

async function refresh() {
  if (pending) return;
  const at = flips;
  const s = await send("getStats");
  caps ??= await send("getCapabilities");
  if (pending || at !== flips) return;
  render(s, caps);
}

async function tick() {
  try {
    await refresh();
  } finally {
    setTimeout(tick, 1000);
  }
}

$("siteSwitch").addEventListener("change", async (event) => {
  if (!stats?.web) return;
  pending++;
  flips++;
  await send("setSiteEnabled", { site: stats.site, enabled: event.target.checked, tabId: stats.tabId });
  pending--;
  await refresh();
});
for (const b of document.querySelectorAll("[data-switch]")) {
  b.addEventListener("click", async () => {
    if (!stats?.web) return;
    const on = b.getAttribute("aria-pressed") !== "true";
    b.setAttribute("aria-pressed", String(on));
    pending++;
    flips++;
    await send("setSiteSwitch", { site: stats.site, name: b.dataset.switch, enabled: on, tabId: stats.tabId });
    pending--;
    await refresh();
  });
}
async function setSite(enabled) {
  pending++;
  flips++;
  await send("setSiteEnabled", { site: stats.site, enabled, tabId: stats.tabId });
  pending--;
  await refresh();
}
$("broken").addEventListener("click", () => {
  if (!stats?.web) return;
  localStorage.setItem("trial", stats.site);
  setSite(false);
});
$("trialKeep").addEventListener("click", () => {
  localStorage.removeItem("trial");
  refresh();
});
$("trialUndo").addEventListener("click", () => {
  localStorage.removeItem("trial");
  setSite(true);
});
$("companies").addEventListener("click", () => {
  const open = $("companyList").hidden;
  $("companyList").hidden = !open;
  $("companies").setAttribute("aria-expanded", String(open));
});
$("picker").addEventListener("click", async () => {
  const res = await send("startPicker");
  if (res?.ok) window.close();
});
$("zapper").addEventListener("click", async () => {
  const res = await send("startPicker", { mode: "zap" });
  if (res?.ok) window.close();
});
$("logger").addEventListener("click", async () => {
  await send("openLogger");
  window.close();
});
$("settings").addEventListener("click", () => {
  api.runtime.openOptionsPage();
  window.close();
});

applyI18n();
tick();
