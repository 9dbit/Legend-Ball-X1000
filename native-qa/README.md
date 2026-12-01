# XDPLAY Beta 01 native display qualification

This branch binds the existing native UI's amounts to the shared XDPLAY currency
renderer using a separate, loopback-only synthetic display harness. It does not
connect this game to Provider Core, authenticate an operator, debit an operator
wallet, or qualify a hosted runtime. The server creates a fixed synthetic session;
no session can be supplied from URL parameters, browser storage, or postMessage.

The normal game server and normal HTML do not import the test bootstrap or expose
its session endpoint. The harness requires `NODE_ENV=test` and
`XDPLAY_NATIVE_DISPLAY_TEST_ONLY=true`, refuses Railway/database configuration,
binds only 127.0.0.1, and verifies the request Host and Origin. SDK modules are
vendored byte-for-byte from Soft-Tech/provider-dashboard/sdk. The display snapshot
pins game, operator, session, player identity, transaction scale, version and expiry.
Invalid present snapshots block native script loading; expiry blocks controls.

Actual balance, stake/cost, reward and history display consumers use the renderer
only when the harness has installed a validated snapshot. Native engine state,
reward rules, random generation and ledger operations keep original units. The
numeric boundary accepts only safely representable native minor amounts, tolerating
binary representation noise within two machine epsilons at the value magnitude; fractional native
minor amounts and unsafe integers fail. HTML consumers escape formatted text.

Run `node --test native-qa/test.mjs`. Browser qualification runs
`node native-qa/browser.mjs` with Playwright 1.58.2 Chromium; Legend must run
`npm run prepare:play` first. CI captures desktop/mobile screenshots of the actual
native game UI, checks a real local demo round, and rejects cross-game, expired and
currency-mismatched sessions before native game initialization. Generated proof
explicitly records `native_provider_connected:false` and `production_enabled:false`.
