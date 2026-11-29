# Store submissions

Pushing a `v*` tag builds both packages, creates the GitHub release, and then submits the build to
addons.mozilla.org and the Chrome Web Store (as uBlock Origin does). Each store step runs only when its
repository secrets exist; without them it is skipped and the store is updated by hand. Reviews still
happen on the stores' side; nothing waits for them.

- AMO: `web-ext sign --channel listed` with the release notes of that version from `docs/CHANGELOG.md`
  (`tools/store-notes.mjs`), the reviewer note, and `git archive` of the tag as source code.
- Chrome Web Store: `chrome-webstore-upload-cli` uploads `dist/privablock-chromium-<version>.zip` and
  publishes it. A submission still in review blocks the next one: tag again only after it is through.
- The weekly `lists-*` Chromium rebuilds are not sent to the Chrome Web Store (each would start a review).

## One-time keys (owner)

Add each value with `gh secret set NAME -R TNFX1/PrivaBlock` (it asks for the value; nothing is echoed).

### addons.mozilla.org

1. Signed in to AMO, open https://addons.mozilla.org/developers/addon/api/key/ and generate credentials.
2. `AMO_JWT_ISSUER` = "JWT issuer", `AMO_JWT_SECRET` = "JWT secret".

### Chrome Web Store

Follow https://github.com/fregante/chrome-webstore-upload-keys (summary):

1. https://console.cloud.google.com → new project (e.g. "privablock-cws") → *APIs & Services → Library* →
   enable **Chrome Web Store API**.
2. *OAuth consent screen*: External, app name "PrivaBlock CI", your e-mail; add yourself as a test user,
   then **Publish app** (in "Testing" the refresh token expires after 7 days).
3. *Credentials → Create credentials → OAuth client ID*, type **Web application**, authorized redirect URI
   `https://developers.google.com/oauthplayground`. Note the client ID and secret.
4. https://developers.google.com/oauthplayground → gear icon → "Use your own OAuth credentials" (client ID
   and secret) → scope `https://www.googleapis.com/auth/chromewebstore` → Authorize → "Exchange
   authorization code for tokens" → copy the **refresh token**.
5. Publisher ID: Chrome Web Store dashboard → *Account*; extension ID: the item's ID in the dashboard.
6. Secrets: `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_PUBLISHER_ID`, `CWS_EXTENSION_ID`.
