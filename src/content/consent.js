// Cookie banners: where a page uses a known consent tool, PrivaBlock presses its own "Reject all" button
// (the lists only hide banners, which gives no answer). Only these exact buttons are ever clicked, once a page.
(() => {
  // [consent tool, its "reject" button]; a third entry is a text the button must show (tools whose
  // markup marks no button as "reject").
  const REJECT = [
    ["OneTrust", "#onetrust-reject-all-handler"],
    ["Cookiebot", "#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll"],
    ["Didomi", "#didomi-notice-disagree-button"],
    ["Usercentrics", "#usercentrics-root >>> [data-testid='uc-deny-all-button']"],
    ["Quantcast", ".qc-cmp2-summary-buttons button[mode='secondary']", /reddet|reject|disagree|decline|ablehnen|refuser|rifiuta|rechazar/i],
    ["CookieYes", ".cky-btn-reject"],
    ["Complianz", ".cmplz-btn.cmplz-deny"],
    ["iubenda", ".iubenda-cs-reject-btn"],
    ["Osano", ".osano-cm-denyAll"],
    ["Klaro", ".klaro .cn-decline"],
    ["Cookie Notice", "#cn-refuse-cookie"],
    ["Termly", "[data-tid='banner-decline']"],
    ["Borlabs", "#BorlabsCookieBox [data-cookie-refuse]"],
    ["Google", ".fc-consent-root .fc-cta-do-not-consent"],
    ["Sourcepoint", "button.sp_choice_type_REJECT_ALL"],
    ["TrustArc", "#truste-consent-required"],
  ];

  function find(selector) {
    const [host, inner] = selector.split(" >>> ");
    const el = document.querySelector(host);
    return inner ? el?.shadowRoot?.querySelector(inner) : el;
  }

  globalThis.privablockConsent = function rejectCookies(done) {
    let timer = 0;
    const started = Date.now();
    const attempt = () => {
      for (const [tool, selector, text] of REJECT) {
        const button = find(selector);
        if (!button || (text && !text.test(button.textContent || ""))) continue;
        clearInterval(timer);
        button.click();
        done?.(tool);
        return true;
      }
      if (Date.now() - started > 15000) clearInterval(timer); // banners come late on some pages; not forever
      return false;
    };
    const start = () => {
      if (!attempt()) timer = setInterval(attempt, 400);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  };
})();
