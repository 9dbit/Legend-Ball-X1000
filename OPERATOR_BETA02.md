# Legend Ball X1000: operator sandbox adapter

This candidate adds a disabled-by-default, server-side XDPLAY operator adapter to the existing game. The browser renders a server-owned result; the operator wallet remains behind Core. The original game engine, probability configuration, bet model and mathematical outcomes are unchanged.

This is a reconstructed candidate based on `c8f1e726881b8cf4f601b9a404f9eb18425893c8`. Source hashes in `operator-qa/source-proof.json` identify the unchanged mathematics and the vendored display SDK. It does not claim byte-for-byte recovery of previously unavailable commit objects.

## Build and start

Use Node.js 24 or newer because the durable journal uses `node:sqlite`. The repository Dockerfile uses Node 24, expands the existing media archives and prepares the public assets during image construction.

```sh
node scripts/prepare-play.mjs
node server.mjs
```

`npm start` also prepares the public assets through its `prestart` script. Set `PORT` to the service target port; the default is 3000. The same image supports port 8080 through `PORT=8080`. The production process is `node server.mjs`; no separate callback service is needed.

For a clean local checkout, the original media archives must be expanded as in the Dockerfile before expecting all art and audio to load. The server API does not require a browser build pipeline.

## Configuration

Provider mode is disabled when `AGENCY_WALLET_MODE` is unset. A launch token presented while provider mode is unavailable fails before demo gameplay starts.

| Variable | Requirement |
| --- | --- |
| `AGENCY_WALLET_MODE` | Set to `sandbox` to enable the adapter. |
| `AGENCY_ENVIRONMENT` | Explicitly set to `sandbox`; other environments cannot play. |
| `AGENCY_DEPLOYMENT_ID` | Explicit native deployment identity, bound to its database. |
| `AGENCY_CORE_DEPLOYMENT_ID` | Explicit Core deployment identity and signature audience. |
| `AGENCY_WALLET_ORIGIN` | Core HTTPS origin, without a path, credentials, query or fragment. |
| `AGENCY_WALLET_KEY_ID` | Core-issued, game-scoped native engine key identifier. |
| `AGENCY_WALLET_SECRET` | Matching signing secret of at least 32 characters. Inject through private configuration. |
| `LEGEND_AGENCY_DB_PATH` | Absolute path to the SQLite journal on persistent storage. |
| `SKYGATE_RELEASE_DIR` | Persistent directory for the inherited release store. |
| `AGENCY_OPERATOR_ID` | Optional additional restriction to one operator. |
| `NODE_ENV` | Set to `production` for a hosted runtime with secure session cookies and private Studio protection. This does not unlock production gameplay. |
| `PORT` | HTTP listener port. |
| `SOURCE_COMMIT` | Source revision reported by health when the platform source label is absent. |
| `AGENCY_WALLET_LOCAL_QA` | Set to `1` only for explicitly local qualification with a loopback Core HTTP origin. |

On recognized hosted infrastructure, persistent-storage verification must succeed before the native database opens. One process/replica per native database is supported. The process binds the database to its environment, game, native deployment and Core deployment; changing these identities requires a new database.

Studio remains private in hosted provider mode. The existing Studio authentication variables are independent of operator launch credentials. The public root redirects to `/play/` in provider mode.

## Launch and native HTTP API

The supported operator launch is a top-level navigation to:

```text
/play/#softtech_launch=<one-time-token>
```

The browser removes the token from the address before making a request. It keeps the token only in memory, then sends it to `POST /api/agency/launch`. It never puts the token into browser storage. This milestone does not claim embedded/iframe operator integration.

The launch request is `{"token":"<one-time-token>"}`. Its response includes a flat `session_id`, an authenticated `xdplay_display_session`, session expiry and Core-approved navigation. The server issues the `legend_agency` cookie with `HttpOnly` and `SameSite=Strict`; hosted HTTPS also sets `Secure`.

| Route | Behavior |
| --- | --- |
| `GET /api/agency/mode` | Reports whether sandbox provider mode is enabled. |
| `POST /api/agency/launch` | Redeems the Core token and establishes the bound native session. |
| `GET /api/agency/context` | Returns the pinned display session and navigation. |
| `GET /api/agency/state` | Returns authoritative operator balance, reserved amount, native release/config identity and up to 30 settled rounds for the current session. It reconciles a pending saved round before returning state. |
| `POST /api/agency/spin` | Creates or resumes one server-owned round. |
| `GET /health` | Reports source revision, bound deployment identity, process boot identifier, journal/transport state and pending round count. |

All context, state and spin requests require both the session cookie and `X-XDPLAY-Session: <session_id>`. The browser stores this nonsecret session identifier in per-tab `sessionStorage`. A tab with an old session cannot use a cookie replaced by another launch. Missing or mismatched headers fail before wallet mutations.

POST requests require `Content-Type: application/json`, `X-Legend-Client: agency-ui`, and same-origin request metadata. Request bodies are bounded. There is no native reset, balance-edit, seed, outcome override or browser settlement API.

A spin accepts exactly:

```json
{
  "request_id": "<UUID-v4>",
  "bet": "2",
  "ante": false,
  "buy_bonus": false,
  "release_id": "bundled"
}
```

Use the current `release_id` from state. The bet is a transaction-currency major-unit decimal string; stake representability is checked against the pinned currency scale. Payout conversion uses the documented half-up minor-unit rule. The server rejects unexpected fields and invalid combinations.

A successful spin returns `id`, `request_id`, the complete authoritative `round` trace, `bet`, `cost_minor`, `payout_minor`, release/config identity and fresh `state`. Minor amounts are integer strings; the accompanying decimal `cost`, `payout` and balance fields support the inherited renderer. The browser uses the returned trace and balance without generating its own outcome.

An uncertain response must be retried with the same request ID and unchanged payload. The browser persists that pending request before sending it. It does not create another request ID merely because a response was lost.

## Core protocol and recovery

The native server calls signed `POST /api/v4/agency-game/{redeem,status,round-status,reserve,settle}` endpoints. Signing uses the existing `agency.v2` protocol, a fresh transport nonce and timestamp, explicit sandbox environment, and the expected Core deployment audience. Native credentials never enter public JavaScript.

A new round follows this order:

1. Validate the authenticated session, pinned currency/display metadata, expiry, release identity and bet.
2. Generate one outcome using the unchanged server-loaded engine and a fresh server seed.
3. Commit the complete outcome, stake, payout, maximum liability, immutable session, request fingerprint and round ID to SQLite before any reserve request.
4. Reserve the operator stake through Core, then settle only the saved payout with an evidence digest of the saved result.
5. Mark the local round settled only after an authoritative successful settlement or a matching settled status.

A partial unique index permits only one pending round per player/operator. Duplicate concurrent requests share the same persisted outcome. A conflicting payload or session reuse is rejected.

On an unknown response or restart, the adapter first asks Core for the existing round status. It checks tenant, session, game, round reference, currency, scale, stake, maximum payout, central round ID and any persisted payout/evidence. A known settled round completes locally; a known reserved round resumes settlement; an absent round retries the original saved reservation. Conflicting or unknown status keeps the saved round pending. A definitive rejected reservation is terminal for that request.

Background reconciliation also resumes accepted rounds after their launch session expires. Expiry prevents new gameplay. Accepted round recovery uses persisted server records, never a newly generated outcome.

## Display and navigation

The vendored `createOperatorGameDisplay` helper accepts only a Core-authenticated sandbox operator envelope:

- `v2_session_kind: "operator-sandbox"`
- `v2_synthetic_only: false`
- `commercial_invoice_eligible: false`
- matching game, operator, player, session, currency, scale, expiry, environment and Core identity
- pinned `xp_`, `xf_` and currency-display metadata

Status must agree with the original redeemed session. Display currency is presentation only; wallet transactions continue to use the pinned native currency and integer minor units. The original synthetic display harness retains its separate synthetic-only guard.

Navigation uses the return/support URLs authenticated by Core. Session expiry or an invalid display envelope disables gameplay.

The top-level health marker `provider: "soft-tech"` is a wire-compatibility value for the existing Core health contract. Public product branding remains XDPLAY.

## Qualification commands and claim boundaries

```sh
npm test
node --test operator-qa/*.test.mjs native-qa/test.mjs
node operator-qa/browser.mjs
node native-qa/browser.mjs
```

The browser checks require Playwright and Chromium. `operator-qa/browser.mjs` optionally accepts `PLAYWRIGHT_CHROMIUM_EXECUTABLE` for an installed local executable. CI prepares the browser and runs both native-server and existing synthetic display checks.

The native tests exercise real HTTP signing, the production server entry point, durable outcome-before-reserve behavior, duplicate and lost-response recovery, process/database reopening, session isolation, pinned identity/currency rejection, expiry and production locks. The browser check loads the real public UI against the real native server and a signed, loopback Core protocol fixture, with the local client outcome generator disabled during a spin.

The protocol fixture is explicitly local test support. Its reports do not establish hosted deployment readiness or an external operator wallet's conformance. Runtime screenshots and proof JSON are written under ignored `qa-artifacts/`; they are not source configuration.

The inherited research RNG is unchanged and is not claimed to be independently qualified. Real-money gameplay and production release gates remain disabled.

