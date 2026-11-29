// The privacy report: which companies' trackers were blocked, per page and over the last 7 days.
// Pure functions; the backgrounds keep the data. Company data: AdGuard companiesdb (see companies-data.js).
import DATA from "./companies-data.js";

/** Index of the company running `host` (or one of its parent domains), or -1. */
export function companyOf(value) {
  let host = String(value || "").toLowerCase().replace(/\.$/, "");
  while (host) {
    const i = DATA.domains[host];
    if (i !== undefined) return i;
    const dot = host.indexOf(".");
    host = dot < 0 ? "" : host.slice(dot + 1);
  }
  return -1;
}

export const companyName = (i) => DATA.names[i] || "";
/** ads / analytics / social / chat / comments / video / other */
export const companyKind = (i) => DATA.kinds[i] || "other";

// The week: { "YYYY-MM-DD": { site: { companyIndex: count } } }, today plus the 6 days before.
const DAYS = 7;
const dayNumber = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);

/** Count one blocked request of `company` on `site` (unknown companies, -1, are left out). */
export function addHit(week, day, site, company) {
  if (company < 0 || !site) return week;
  if (!week[day]) {
    // a new day: what fell out of the 7 goes now, not only when the report is read (later days stay: clocks move)
    for (const old of Object.keys(week)) if (!(dayNumber(day) - dayNumber(old) < DAYS)) delete week[old];
  }
  const sites = (week[day] ||= {});
  const counts = (sites[site] ||= {});
  counts[company] = (counts[company] || 0) + 1;
  return week;
}

/** Drop the days that fell out of the last 7 (also anything not a date). */
export function prune(week, today) {
  const now = dayNumber(today);
  for (const day of Object.keys(week)) {
    const age = now - dayNumber(day);
    if (!(age >= 0 && age < DAYS)) delete week[day];
  }
  return week;
}

const byCount = (a, b) => b.n - a.n || a.name.localeCompare(b.name);
const named = (counts) => Object.entries(counts).map(([i, n]) => ({ name: companyName(+i), kind: companyKind(+i), n })).filter((c) => c.name);

/** The companies of one page ({ companyIndex: count }), most requests first. */
export function pageCompanies(counts = {}) {
  return named(counts).sort(byCount);
}

/** The week in numbers: blocked total, every company, and the 5 sites where most companies tried. */
export function summary(week, today) {
  prune(week, today);
  const companies = {};
  const sites = {};
  let blocked = 0;
  for (const day of Object.values(week)) {
    for (const [site, counts] of Object.entries(day)) {
      const s = (sites[site] ||= { site, set: new Set(), n: 0 });
      for (const [i, n] of Object.entries(counts)) {
        companies[i] = (companies[i] || 0) + n;
        s.set.add(i);
        s.n += n;
        blocked += n;
      }
    }
  }
  return {
    blocked,
    companies: pageCompanies(companies),
    sites: Object.values(sites).map(({ site, set, n }) => ({ site, companies: set.size, n }))
      .sort((a, b) => b.companies - a.companies || b.n - a.n || a.site.localeCompare(b.site)).slice(0, 5),
  };
}
