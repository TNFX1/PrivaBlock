// AMP: Google's copies of news pages (google.com/amp/s/…, *.cdn.ampproject.org/c/s/…) let Google see
// every article read. The visitor goes to the publisher's own page instead.
const AMP = [
  /^https:\/\/(?:www\.)?google\.[a-z.]+\/amp\/s\/([^#]+)/,
  /^https:\/\/[a-z0-9-]+\.cdn\.ampproject\.org\/[cvw]\/s\/([^#]+)/,
];

/** The publisher's own https address for a Google AMP address, or undefined. */
export function ampTarget(url) {
  for (const re of AMP) {
    const m = re.exec(url);
    if (m) return "https://" + m[1];
  }
}

/** The same redirects as declarativeNetRequest rules (Chromium); ids are set by the caller. */
export const AMP_RULES = [
  "^https://(?:www\\.)?google\\.[a-z.]+/amp/s/([^#]+)",
  "^https://[a-z0-9-]+\\.cdn\\.ampproject\\.org/[cvw]/s/([^#]+)",
].map((regexFilter) => ({
  priority: 5,
  action: { type: "redirect", redirect: { regexSubstitution: "https://\\1" } },
  condition: { regexFilter, resourceTypes: ["main_frame"] },
}));
