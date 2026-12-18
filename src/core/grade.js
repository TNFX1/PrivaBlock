// The tracking grade (A best, F worst): how many tracking companies a page brought in, plus how many
// requests they made. Each company is a point; the requests add points on a log scale (10 → 1, 20 → 2,
// 40 → 3, 80 → 4…), so one company firing 500 requests grades worse than a quiet one, but no amount of
// requests from one company outweighs many companies.
const STEPS = [[1, "A"], [3, "B"], [5, "C"], [8, "D"], [12, "E"]];

/** Points for `companies` known companies and `requests` blocked requests from them. */
export function trackingScore(companies, requests = 0) {
  if (!(companies > 0)) return 0;
  return companies + (requests >= 10 ? Math.min(7, Math.round(Math.log2(requests / 5))) : 0); // 7 points at most (640+ requests)
}

/** "A"–"F", or "" when no known company was blocked. */
export function trackingGrade(companies, requests = 0) {
  if (!(companies > 0)) return "";
  const score = trackingScore(companies, requests);
  for (const [most, grade] of STEPS) if (score <= most) return grade;
  return "F";
}
