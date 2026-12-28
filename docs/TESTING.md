# Testing

This guide owns test commands, coverage, and evidence collection procedures. Use [contributor setup](CONTRIBUTING.md#local-setup) to prepare the local stack and the [merge smoke checklist](MERGE_SMOKE_CHECKLIST.md) to record acceptance and release sign-off.

The current gate covers deterministic repository media evidence, DRY add-on pricing, resumable Stripe processing and reconciliation, durable email delivery evidence, cache and protected-recovery closure, XML/text sitemap parity, deployed crawl verification, final-sale policy disclosure, localized admin review, and protected-recovery dependency posture.

The default test path is Store-only. It covers product pages, cart behavior, first-party checkout, Store admin operations, coupons, order lookup, reminders, content safety, and Worker security.

## Choose a test by change

Run the smallest relevant group from the repository root after
[local setup](CONTRIBUTING.md#local-setup). Each command uses local fixtures.
For a release, also run `npm run test:premerge` and the applicable provider checks.

| Change | Focused command |
| --- | --- |
| Catalog generation and price validation | `npx vitest run tests/unit/local-catalog-sync.test.ts tests/unit/store-catalog.test.ts tests/unit/store-order-draft.test.ts` |
| Ticket holds, inventory and public availability | `npx vitest run tests/unit/checkout-holds.test.ts tests/unit/tier-inventory-do.test.ts tests/unit/public-store-inventory-endpoint.test.ts` |
| Webhook replay and reconciliation | `npx vitest run tests/unit/stripe-webhook-resume.test.ts tests/unit/store-payment-reconciliation.test.ts` |
| Downloads, registrations and email | `npx vitest run tests/unit/store-download-access.test.ts tests/unit/event-registration.test.ts tests/unit/email-outbox.test.ts` |
| Shipping and local tax estimates | `npx vitest run tests/unit/shipping.test.ts tests/unit/tax.test.ts tests/unit/open-us-tax.test.ts tests/unit/address-consistency.test.ts` |
| Dashboard access and read caching | `npx vitest run tests/unit/admin-auth.test.ts tests/unit/admin-isolation.test.ts tests/unit/workers-cache-policy.test.ts` |

For price changes compare both [catalog outputs](PROJECT_OVERVIEW.md#current-catalog).
For documentation changes, check relative links and build with `JEKYLL_ENV=production
bundle exec jekyll build`. The public artifact must omit the maintainer guides,
agent instructions and changelog. The premerge artifact check enforces this.

## Shared Dependency Checks

`npm run jekyll-template:check` verifies that the 17 locally built Jekyll
integration files still match the exact pinned golden-project template. The
pre-merge gate runs this check before builds and also rejects the template
submodule from generated site output. `npm run jekyll-template:sync` is an
explicit upgrade-branch operation, not a build step.

The [project overview](PROJECT_OVERVIEW.md#shared-foundations-and-ownership) records the shared dependency pins. After cloning, switching branches, or reviewing a shared dependency upgrade, initialize the recorded commits and run the narrow pin/drift contract before broader tests:

```bash
git submodule update --init --recursive
npx vitest run tests/unit/platform-pin.test.ts tests/unit/jekyll-template-pin.test.ts
npm run jekyll-template:check
```

The root `esbuild` and `smol-toml` dependencies are exact pins matching Platform's
build-core and release-core manifests. Upgrade them with the reviewed Platform
gitlink, then update the root manifest and lockfile together. Dependabot keeps
these two packages outside the general development group so their individual
upgrade proposals receive a coordinated Platform review. They are not ignored,
and security updates remain visible. The platform pin suite verifies the
declared and resolved versions against the shared manifests.

`npm run test:premerge` temporarily synchronizes Worker configuration for its
release-shaped checks and restores the tracked `worker/wrangler.toml`
byte-for-byte on success or failure. Podman test wrappers use `store-test-worker-wrangler`, separately from the preview’s `store-dev-worker-wrangler`; they must not reuse or reset preview payment records. `podman-wrangler-state.test.ts` and the wrapper tests cover this isolation. A focused unit regression exercises that
setup/cleanup path. The checked-in top-level defaults must remain the localhost
site at port `4002`, Worker at port `8989`, and matching localhost CORS origin.

## Quick Commands

Host launchers preserve patched Node on PATH or select an NVM release at least
22.23.4, 24.22.1, or 26.12.1 on those major lines. They fail if none is installed.
This prevents an older NVM cache from replacing a repaired system runtime.
Worker and Playwright container builds copy the verified Node 24.22.1 executable;
their new image tags bypass old local images, and entrypoints check the runtime
before installing dependencies. Existing running containers must be restarted.

US local-tax changes use `tests/unit/open-us-tax.test.ts` and
`tests/unit/tax.test.ts`; checkout ZIP-edit browser cases also cover the combined
NYC rate and the explicit local-coverage fallback label. Tests pin their clock
to the reviewed snapshot date so future source expiry is separately exercised.
See [Tax data](TAX.md) before accepting a rate refresh.

Address consistency uses `tests/unit/address-consistency.test.ts` (exact ZIPs,
state names, aliases, unknown/international data and canonical API rejection)
and `tests/e2e/address-consistency.spec.ts` (billing/shipping, English/Spanish,
optional city corrections and delayed responses). `checkout-holds.spec.ts`
starts with prepared payment, then edits ZIP/state and verifies payment pauses,
totals refresh, fields survive, focus stays put and scrolling happens only on
the first payment reveal.

The same checkout browser suite checks email edits after payment is prepared,
including pauses at an unfinished domain and an address longer than 254
characters. Its intent fixture uses the Worker's email validator so browser
readiness drift fails the test; completing the email must resume automatically
while preserving fields, focus and scroll. Slow-preview cases also keep tax responses pending during initial preparation and ZIP edits: payment fields must mount before those previews finish, while Pay stays disabled until the estimates settle. The Worker remains authoritative for shipping and tax. Genuine preparation failures still
require Retry, and uncertain cancellation must still block another payment.

```bash
bundle exec jekyll build --quiet
npm run test:unit
npm run test:unit:coverage
npm run test:i18n
npm run test:seo
npm run test:content-security
npm run test:security
npm run backup:plan
npm run backup:inventory:audit
npm run restore:rehearse
SITE_URL=http://127.0.0.1:4002 WORKER_URL=http://127.0.0.1:8989 ./scripts/test-worker.sh --podman
npm run test:e2e:headless
```

Runtime-dependent defaults use the Podman stack so Worker and browser checks run against the production-like local environment. Use `npm run test:security:host`, `npm run test:e2e:host`, or `npm run test:e2e:headless:host` only for focused host-debugging sessions where the local Worker/site are already managed separately.

Browser component fixtures load generated styles from the configured site URL,
not a local `_site` directory. The site and Playwright may run in different
containers; stylesheet HTTP errors or an unexpected content type still fail the
fixture before its layout assertions.

Performance and operational policy checks:

```bash
npm run build
npm run test:performance:budgets
npm run test:performance:lighthouse
npm run test:cache-policy
npm run test:crawl-endpoints -- --base=https://shop.dustwave.xyz
npm run localization:review -- --output-dir=/tmp/store-localization-review
npm run production:posture -- --secrets-file=/path/to/wrangler-secret-list.json
```

The scheduled production-posture audit also requires `preview_urls = false` to be explicit in `worker/wrangler.toml`. Missing or enabled Worker preview URLs are a release-blocking configuration drift finding.

The production-posture unit fixture supplies production origins in memory while
the tracked Wrangler defaults remain localhost-safe. Product-status coverage
separately proves that an archived dashboard payload survives canonical Worker
normalization and rewrites repository markdown. The catalog suite also pins Film
Fatale to archived Worker validation, while the product-options unit and public
browser suites prove client synchronization cannot re-enable an archived direct
page and that public JSON omits it. The admin browser suite checks desktop help
spacing, visible pending-archive guidance, the submitted status, exact-commit
deployment tracking, no premature catalog refresh, and measured completion.

Lighthouse runs through `podman-stack-run.sh` by default. Production posture accepts Wrangler's secret-name JSON only and never reads secret values. Session/download/audit tests prove CSRF/role gates, data minimization, redaction, rate-limit thresholds, and audit behavior.

Use [contributor setup](CONTRIBUTING.md#local-setup) for service URLs and [configuration synchronization](CONTRIBUTING.md#configuration-and-product-changes) for local catalog recovery. The `local-catalog-sync` and `local-admin-publish` unit suites cover real temporary repository writes, regeneration, and Worker readiness without touching the shop's product files or external providers.

The local repository sidecar stops polling and closes its HTTP server on SIGTERM
or SIGINT, then lets active catalog generation finish before exiting. Tests wait
for that exit before removing temporary repositories; a controlled in-flight
generator regression guards against orphan Ruby writes during cleanup.

## Opt-in Jev Message Pilot

`npm run test:jev` runs a local, advisory semantic review of built-in synthetic
customer messages in English and Spanish. It is separate from `npm test`, CI,
pre-merge, and release gates. It follows CutNotes' scoped-question and review
pattern; CutNotes' calibrated threshold is not evidence of accuracy for Store.

```bash
npm run test:jev -- --dry-run
npm run test:jev
# Prefer the existing Wrangler login over an environment token when necessary:
npm run test:jev -- --wrangler-auth
```

The preview requires Node, Ruby and installed repository dependencies, but no
credentials or network. Live runs use `CLOUDFLARE_ACCOUNT_ID` (falling back to
Store's existing Wrangler account configuration) and `CLOUDFLARE_API_TOKEN`, or
the installed Worker's existing Wrangler login. Missing authentication fails;
the command never logs in, installs dependencies, reads `.dev.vars`, or deploys.

Store owns `tests/fixtures/jev-messages.json` and `scripts/jev-messages.mjs`.
The pinned Platform `test-core/jev` entry owns request construction, bounded
Cloudflare transport, response validation, review decisions and batch execution.
Store owns fixture selection, credential discovery, limits and interpretation.
The pilot uses the existing translator and `STORE_EMAIL_CAPTURE_PAYLOAD` mode:
no copied email templates, actual recipients, live orders, RSVP answers or
provider sends. Only selected repository UI copy, rendered synthetic email
subjects/plain text, and requirements are submitted. There is no arbitrary
input-file option. The plain-text review does not prove HTML layout, browser
state transitions, accessibility, payment correctness or email delivery.

The initial corpus covers conditional order lookup, pending payments, one-email
reminder consent, expiring one-time lookup links, reminder opt-out, and free RSVP
confirmations. Spanish candidates receive the same requirements plus an
English/Spanish meaning comparison. Eighteen labeled controls include faithful
and deliberately flawed messages in both languages, an instruction-injection
example, and a translation pair. These are engineering labels, not independent
human translation approval or a held-out benchmark.

Each run validates locale completeness and unresolved interpolation before
authentication. The batch has hard client limits of 40 requests, 80 questions,
and 16,000 UTF-8 bytes per request, with a 45-second request timeout and no
automatic retries, fallback, purchases or top-ups. These limits bound work,
not provider billing; current pricing is shown in the Cloudflare dashboard.
Requests use [Cloudflare's Jev endpoint](https://developers.cloudflare.com/ai/models/typesafe/jev/)
with cache and gateway logging disabled through request headers.

New evidence goes under ignored `jev-results/jev-<timestamp>/`, or a new
`--output-dir` directory. Existing evidence is never overwritten. The default
directory is separate from Playwright output, which browser tests clear.
`requests.json` shows what is sent; `report.json` retains source hashes, questions, model,
probabilities, usage and durations; `review.md` pairs each requirement with the
actual candidate. Retain useful diagnostic runs locally and remove disposable
runs from `jev-results` when no longer needed; this introduces no production
storage or backup family.

The provisional probability margin is 0.10 with `jev-1.13.0` as the expected
model. Near ties, uncertain answers and other model versions need review.
Known-answer control errors prevent an overall pass. No threshold is fitted or
changed during a run. Exit 0 means
an explicit preview or a completed pilot with no flags; exit 1 means review;
exit 2 means incomplete/error. A preview is always marked incomplete, and every
report says `releaseAccepted: false`. A passing pilot never overrides exact
tests or human review. Review the pilot's false passes, false failures and
language-specific findings before proposing any default or CI gate.

## Browser Coverage

Default Playwright specs:

- `tests/e2e/accessibility-public-pages.spec.ts`
- `tests/e2e/public-page-controls.spec.ts`
- `tests/e2e/admin-dashboard.spec.ts`

These cover public layout/accessibility, product-card and product-detail controls, one-request confirmed-inventory refresh on the homepage and product detail, storefront filters, localized product routes, cart quantity updates, keyboard add-to-cart flow, direct-link multi-attendee RSVP registration and storage privacy, zero-total checkout without payment UI, paid-checkout payment UI preservation, customer order lookup, Store admin login, Store readiness/audit/reconciliation export, Store order CSV/attendee CSV/check-in/download access flow, guided RSVP question creation and JSON serialization, desktop RSVP response/action containment, product preview address/link/layout parity, product publish and explicit archive confirmation, download replacement upload, coupon management, inventory baseline writes, explicit coordinator availability refresh, scoped Store admin access, responsive order action buttons, and Spanish admin tabs.

Release-focused browser assertions include 200% text-scaling coverage for public checkout/order surfaces and Store admin Products, Orders, Downloads, and Marketing surfaces.

Product-list price ranges are checked at 320, 390, 768, 1024, 1280, and 1440 CSS
pixels, plus Spanish and 200% text on desktop. The range and its variant-pricing
label must remain inside the price column, including amounts at the Worker ceiling.

Product publishing is checked at 320, 390, 768, 1024, and 1440 CSS pixels, plus Spanish and 200% text at tablet width. The shared browser fixture verifies matching status type sizes and line heights, single-line action labels at normal text size, 44px phone/tablet publishing controls, contained editor fields, unbroken elapsed durations, visible sticky status, upload previews, and phase transitions. Mobile coverage also exercises bulk publishing outside the editor.

E2E navigation uses the shared `gotoDomReady` helper, then asserts the page-specific application state. Tests do not wait for every late asset before beginning interaction. Layout and text-scaling checks use a bounded font-readiness wait plus animation frames so an invalid or slow font cannot hang the suite; the visible layout/overflow assertions still determine pass or failure.

## Unit Coverage

```bash
npm run test:unit
npm run test:unit:coverage
```

The coverage command uses the declared `@vitest/coverage-v8` provider and writes text plus local HTML reports. Coverage is diagnostic rather than a release percentage claim: risk-based route, security, Podman, and browser gates remain authoritative, and changes should add focused assertions for touched behavior instead of inflating totals with low-value execution.

`tests/unit/public-store-inventory-endpoint.test.ts`, `tests/unit/store-inventory-projection.test.ts`, and `tests/unit/store-product-options.test.ts` prove that the public inventory route performs one cold projection read behind a fixed-key edge cache, strips limits/claims/product/customer metadata, fails closed without cacheable state, updates all tracked cards and variants from one request, and preserves sold-out controls.

Focused RSVP coverage:

```bash
npx vitest run \
  tests/unit/event-registration.test.ts \
  tests/unit/admin-event-registration.test.ts \
  tests/unit/admin-rsvp-product.test.ts \
  tests/unit/cart-pending-item.test.ts

npx playwright test tests/e2e/public-page-controls.spec.ts \
  --project=chromium --grep "direct-link RSVP"

npx playwright test tests/e2e/admin-dashboard.spec.ts \
  --project=chromium --grep "RSVP responses and actions|builds RSVP questions"
```

These contracts cover schema bounds, dashboard normalization, canonical Worker rejection, historical response snapshots, memory-only guest answers, stale-cart schema repair, attendee rendering, zero-total `Complete order` behavior, no Stripe prewarm, the submitted two-attendee payload, guided question serialization, and expanded desktop roster containment. The paid checkout accessibility flow separately asserts that payment controls remain present.

Focused Store runs:

```bash
npx vitest run \
  tests/unit/workers-cache-policy.test.ts \
  tests/unit/workers-cache-endpoints.test.ts \
  tests/unit/workers-cache-benchmark.test.ts \
  tests/unit/admin-store-read-model.test.ts \
  tests/unit/store-backup-script.test.ts \
  tests/unit/store-restore-script.test.ts \
  tests/unit/store-data-inventory.test.ts \
  tests/unit/store-catalog.test.ts \
  tests/unit/store-coupons.test.ts \
  tests/unit/shipping.test.ts \
  tests/unit/tax.test.ts \
  tests/unit/tier-inventory-do.test.ts \
  tests/unit/order-lookup-email.test.ts \
  tests/unit/event-reminders.test.ts \
  tests/unit/cart-runtime-loader.test.ts \
  tests/unit/page-prefetch.test.ts
```

Pool-adaptation coverage can be rerun directly with:

```bash
npx vitest run \
  tests/unit/add-on-utils.test.ts \
  tests/unit/store-catalog.test.ts \
  tests/unit/media-optimization-script.test.ts \
  tests/unit/email-outbox.test.ts \
  tests/unit/stripe-client.test.ts \
  tests/unit/payment-integrity.test.ts \
  tests/unit/store-payment-reconciliation.test.ts \
  tests/unit/stripe-webhook-resume.test.ts
npm run media:optimize:check
npm run backup:inventory:audit
```

## Security

```bash
npm run test:secrets
npm run test:content-security
npm run test:security
```

The default security suite starts or reuses the Podman Storefront and Worker stack through `npm run test:security:podman`. It runs files serially against the shared Worker and checks Store admin auth boundaries, cart/checkout input validation, oversized payload rejection, Stripe webhook signature enforcement, CORS preflight resilience, and concurrent rate-limit behavior. Use `npm run test:security:host` only when you intentionally want to target an already-running host Worker.

Podman-backed security, Worker smoke, and headless E2E wrappers reset local Wrangler state for their isolated stack before running. This avoids stale Miniflare SQLite state from turning `RATELIMIT` reads into false `503` failures while leaving normal manual `./scripts/dev.sh --podman` state intact.

Workers Cache coverage lives in `tests/unit/workers-cache-policy.test.ts`, `tests/unit/workers-cache-endpoints.test.ts`, `tests/unit/workers-cache-benchmark.test.ts`, `tests/unit/workers-cache-telemetry.test.ts`, `tests/unit/workers-cache-observability.test.ts`, and `tests/unit/admin-store-read-model.test.ts`. It checks canonical request normalization, watermark validation and no-change/full responses, credential stripping, role/scope isolation, global/route/telemetry switches, search and unsafe-route bypasses, TTL/header/tag policy, mutation dependencies, scoped evidence authorization, Analytics Engine field minimization, deployment-scoped weighted quantiles/outlier budgets, stable-deployment and low-sample classification, conclusive disabled/no-candidate evidence, fail-closed probe sanitization/budget/route checks, entrypoint/purge failure fallback, operation budgets, benchmark comparison gates, and evidence redaction.

Backup and restore coverage lives in `tests/unit/store-backup-script.test.ts`, `tests/unit/store-restore-script.test.ts`, `tests/unit/store-data-inventory.test.ts`, `tests/unit/restore-rehearsal.test.ts`, `tests/unit/backup-readiness.test.ts`, `tests/unit/backup-retention.test.ts`, `tests/unit/recovery-traffic-preflight.test.ts`, `tests/unit/recovery-reconciliation-script.test.ts`, `tests/unit/store-recovery-reconciliation.test.ts`, and `tests/unit/store-recovery-endpoint.test.ts`. It checks canonical storage-family coverage, Wrangler v4 100-key/raw-value behavior, private permissions, complete R2 pagination/download gates, sanitized encrypted receipts, checksum manifests, encryption/acknowledgement gates, aggregate-only live/test Stripe reconciliation, maker/checker Durable Object recovery, historical-import exclusion from live claims, quarantine exclusions, production interlocks, preview value/object readback, exact-snapshot cleanup and failure cleanup wiring, derived repair planning, retention safeguards, evidence ages, Worker-wide traffic/error gates, temporary detailed output, and dry-run behavior. `npm run restore:rehearse` adds the representative Podman-backed restore/Worker probe without touching production resources.

## SEO

```bash
bundle exec jekyll build --quiet
npm run test:seo
```

The rendered SEO audit checks non-admin HTML, canonical URLs, descriptions, social metadata, JSON-LD, XML/text sitemap parity, localized alternates, real/non-future sitemap dates, return-policy metadata, and crawl-control rules for `noindex` routes. The live crawl command is a post-deploy check; its unit suite should be used before the candidate is published.

`tests/unit/seo-return-policy.test.ts` renders the actual Jekyll include for
English/Spanish single and variant offers under all three supported return
categories. It verifies every offer resolves to the configured policy, including
non-default country/window values, without inventing shipping rates or reviews.
The rendered audit also rejects missing or mismatched offer policy references
across the built catalog. See [SEO](SEO.md#search-console-product-warnings) for
the remaining data requirements behind optional Search Console warnings.

## Pre-Merge

```bash
npm run test:premerge
```

The pre-merge script runs secret/content audits, i18n completeness, syntax checks, focused Store unit tests, full unit tests, generated-site build artifact checks, SEO audit, Worker security tests, Podman Worker smoke, asset minification checks, and the Podman headless Playwright suite. When host Jekyll gems are unavailable it falls back to a Podman-backed build path. On macOS/Windows, its strict Podman doctor phase requires a stable engine with at least 6 GiB before container-heavy checks begin. If another task already owns the active VM slot, set `CONTAINER_CONNECTION=<connection-name>`; the wrapper will use that engine without starting or restarting `podman-machine-default`.

For changes that trigger [ETHICAL_RISK.md](ETHICAL_RISK.md), record the review result in the PR before merge. Automated checks can prove many mitigations, such as private/no-store routes, consent state, suppression, access control, content safety, i18n completeness, and accessibility. Residual risks that require human review should name the owner/date in the PR or release evidence.

## Release Smoke

```bash
npm run release:smoke -- --evidence-file /tmp/store-release-smoke.md
```

The release smoke wrapper reuses the pre-merge gate, runs launch readiness, runs the Podman headless E2E path when Podman is available, records accessibility automation evidence, runs optional VoiceOver/Whisper transcript evidence when requested, runs rendered i18n/SEO evidence, runs Worker fulfillment evidence, runs read-only provider probes, runs payment smoke readiness, then records the representative Podman restore rehearsal and backup/recovery readiness. The Markdown evidence includes recovery alongside accessibility, i18n, Podman, SEO, providers, checkout/fulfillment, and admin review. Use `--podman-e2e` to require Podman and `--skip-recovery-evidence` only with a documented environment reason.

Focused release commands are also available when a gate needs to be rerun independently:

```bash
npm run release:a11y-evidence
npm run release:screen-reader-evidence
npm run release:i18n-seo-evidence
npm run release:fulfillment-evidence
npm run release:providers
npm run release:payment-smoke
npm run backup:readiness
npm run restore:rehearse
npm run cache:observability
npm run recovery:traffic-preflight
```

`npm run release:i18n-seo-evidence` rebuilds the rendered site, runs the i18n and SEO test suites, and samples English/Spanish public, product, order, admin, sitemap, and robots routes for canonical, hreflang, noindex, copy, and Product JSON-LD expectations. `npm run release:fulfillment-evidence` runs an in-process Worker with mock KV/R2 data and proves signed downloads, download revoke/refresh, event-scoped ticket links, private browser and API check-in verification with the purchaser's order email, admin ticket/RSVP check-in, and order/attendee/reconciliation/audit CSV behavior without calling external providers. The Playwright check-in and reminder email coverage exercises long addresses, emails, and order references at 320, 390, 768, and 1280 pixel widths and rejects horizontal overflow.

`npm run release:screen-reader-evidence` checks whether Whisper and the host platform can support transcript-assisted VoiceOver evidence. Pass `--audio-file <recording>` to transcribe an existing VoiceOver run, or `--record-voiceover` with `VOICEOVER_AUDIO_DEVICE` on macOS to capture VoiceOver output for a target URL. Transcript evidence is optional unless a release explicitly requires assistive-technology speech evidence.

The release smoke wrapper can pass transcript evidence options through directly:

```bash
VOICEOVER_AUDIO_DEVICE=":0" VOICEOVER_CONTROL=ensure-on VOICEOVER_OPEN_APP=Safari \
  npm run release:smoke -- --screen-reader-record-voiceover \
  --screen-reader-url http://127.0.0.1:4002/ \
  --screen-reader-expect "Shop" \
  --evidence-file /tmp/store-release-smoke.md
```

Use an existing recording instead with `--screen-reader-audio-file <recording>`. For reliable VoiceOver capture, prefer a system-audio loopback device; microphone capture can prove the pipeline but depends on room audio and macOS microphone permissions.

`npm run release:providers` is read-only. It checks public DNS and, when credentials or authenticated CLIs are present, GitHub deploy secret names, Cloudflare API/KV/R2/DNS records, Stripe webhook endpoints, Resend domains, and USPS quote fixtures. The probe uses `gh`, `wrangler`, and `stripe` CLI auth as fallback evidence without printing secrets. Stripe endpoint reads require a successful captured `stripe whoami`; a signed-out CLI is skipped without starting interactive login, and raw auth output is never included in evidence. `npm run release:payment-smoke` always runs payment contract checks; the release-grade mutation path is the direct local signed-webhook matrix with `PAYMENT_SMOKE_ALLOW_MUTATION=1`.

Scheduled **Production Posture** runs provider verification without local development variables and without strict skip enforcement. Required production secret names, bindings, origins, and runtime settings remain the configuration gate. Credential-dependent provider checks that cannot run in that workflow are retained in the sanitized artifact as `manual` / not run and do not turn configured production posture into a failure; an explicit provider `FAIL` or provider-command failure still fails the workflow. This is configuration evidence, not a claim that every provider API was contacted.

Use the [local Stripe listener](PAYMENT_PROCESSOR.md#stripe-webhooks) for provider events. Only set `STRIPE_TEST_WEBHOOK_BASE` for a temporary isolated test destination. Keep live keys, production data and outbound email out of test runs.

Release provider and payment probes read `worker/.dev.vars` by default, with shell environment values taking precedence. Use `--no-dev-vars` only for clean-shell CI probes. The direct local webhook path is:

```bash
PAYMENT_SMOKE_ALLOW_MUTATION=1 npm run release:payment-smoke -- --direct-webhook
# Also exercise the new held checkout and same-intent replay:
PAYMENT_SMOKE_ALLOW_MUTATION=1 npm run release:payment-smoke -- --direct-webhook --checkout-holds
```

That path creates Stripe test-mode PaymentIntents for paid digital, paid physical, paid ticket, and failed-payment paths, confirms successful intents with the Stripe test card, signs local `payment_intent.succeeded` or `payment_intent.payment_failed` webhooks with the configured test webhook secret, posts them to the non-production Worker, and polls Store orders until they settle. It also runs a free RSVP checkout without Stripe. Run the Worker with `STORE_EMAIL_DRY_RUN=true` or `RESEND_EMAIL_DRY_RUN=true`; the smoke checks order `emailDelivery` markers to prove customer/admin order emails rendered without calling Resend. It never targets `checkout.dustwave.xyz`. The held variant also checks retryable
card declines, confirmed cancellation, and a real Stripe `requires_action` test
intent followed by safe abandonment. These API checks do not claim a completed
wallet or interactive 3DS challenge. The synthetic ticket/RSVP catalog must have
fixture stock in isolated local state; never change production stock to run them.
RSVP smoke submits the configured attendee name and required answer.

For optional interactive checkout rehearsal outside the release gate, run:

```bash
SKIP_CHECKOUT_PROMPT=1 ./scripts/test-checkout.sh --podman
```

This headed helper is exploratory desktop/browser evidence. It is not part of `npm run release:smoke` because automated payment contracts, direct signed-webhook settlement, and fulfillment evidence cover the release-critical checkout/payment risks more deterministically.

The generated evidence file distinguishes automated checks from external evidence gates: production Cloudflare DNS workflow evidence and provider-console checks for any Cloudflare, Stripe, Resend, USPS, DNS, or R2 probe that was skipped because credentials or CLI access were not available. Optional VoiceOver/Whisper transcript evidence and deployed Stripe settlement evidence can be attached when a release explicitly requires them.

Use [MERGE_SMOKE_CHECKLIST.md](MERGE_SMOKE_CHECKLIST.md) as the release checklist for branches touching checkout, fulfillment, admin, i18n, accessibility, SEO, Podman/release tooling, payment/webhooks, inventory, reminders, or catalog publishing.

## Production Preflight

The launch-readiness check also reads the ignored `_config.local.yml`. In a
fresh release checkout, set `url` and `platform.site_url` to
`http://127.0.0.1:4002` and `platform.worker_url` to
`http://127.0.0.1:8989` for the default HTTP test stack. Run this preflight
in a separate checkout if your working copy uses the local HTTPS preview.

Before deploys that affect checkout, fulfillment, admin publishing, product inventory, or production settings, run from the repository root:

```bash
npm run sync:worker-config
npm run catalog:generate
npm run backup:plan
npm run launch:readiness
bundle exec jekyll build --config _config.yml,_config.local.yml
npm run assets:minify:check
npm run test:unit
```

For checkout, admin, or Worker changes, also run:

```bash
npm run test:security
npm run test:unit -- tests/unit/workers-cache-policy.test.ts tests/unit/store-backup-script.test.ts
cd worker && npx wrangler deploy --dry-run --env="" && cd ..
CI=1 npx playwright test tests/e2e/admin-dashboard.spec.ts --workers=1
SITE_URL=http://127.0.0.1:4002 WORKER_URL=http://127.0.0.1:8989 ./scripts/test-worker.sh
```

Payment-specific setup, webhook, and reconciliation checks are documented in [PAYMENT_PROCESSOR.md](PAYMENT_PROCESSOR.md).

`npm run launch:readiness` checks repo-visible production inputs. `npm run release:providers` can verify external account state when read-only provider credentials are present. Anything skipped by that probe still needs provider-console evidence in the release notes.

For production Cloudflare DNS and admin response-policy evidence, use the `Release Provider Evidence` GitHub Actions workflow. It runs on `main` pushes and can be manually dispatched. It runs the DNS probe with production credentials, then verifies the public English and Spanish admin responses contain the required `private`, `no-store`, `no-transform`, `max-age=0`, and `must-revalidate` directives, no Cloudflare JavaScript Detection/Web Analytics injection markers, and no unexpected `Content-Security-Policy-Report-Only` header. Strict DNS CI requires `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE` or `CLOUDFLARE_ZONE_ID`, and a dedicated `CLOUDFLARE_DNS_API_TOKEN` with `Zone:DNS:Read` for the production zone. Keep DNS permissions separate from the deploy token. If supplying a zone name, the token also needs zone lookup access; otherwise supply the zone ID. The public admin verification needs no credential.

When Chrome reports CSP issues that production verification cannot reproduce, clear the DevTools Issues and Console panels and reload in an extension-free profile. Check the violating script URL: extension-origin AutoConsent or privacy-tool code is not a first-party defect and must not be accommodated with `unsafe-eval`, `unsafe-inline`, or broader source allowlists.

## Manual Store Smoke

Use the [checkout and fulfillment](MERGE_SMOKE_CHECKLIST.md#checkout-and-fulfillment) and [admin dashboard](MERGE_SMOKE_CHECKLIST.md#admin-dashboard) sections of the merge smoke checklist for manual acceptance. Record the target environment, test records, evidence, and any provider sends separately from automated dry-run results.

## Production Checklist

Production configuration and deployed behavior checks live in the [merge smoke checklist](MERGE_SMOKE_CHECKLIST.md#production-checklist). Test execution and provider evidence procedures remain above; deployment and rollback steps live in [Workflows](WORKFLOWS.md#deployment-workflow).

### Product media publishing regressions

```bash
npx vitest run tests/unit/product-media-preparation.test.ts tests/unit/commit-publish-media.test.ts tests/unit/github-retry.test.ts tests/unit/workflow-security.test.ts
npx playwright test tests/e2e/admin-dashboard.spec.ts --project=chromium
node scripts/optimize-media.mjs --publish-check
```

The preparation fixtures cover source preservation, same-path replacements, stale manifest provenance, failed encoders, broken references, larger-output skips, and concurrent repository edits. Browser fixtures deliberately return 404 for uploaded public URLs and verify both preview surfaces, compact mobile/desktop progress, and retry without reuploading. These checks do not perform a production deployment. Local repository mode continues to report local catalog regeneration separately from GitHub media/deployment jobs.


## Checkout holds

Run `npx vitest run tests/unit/checkout-holds.test.ts tests/unit/cart-pending-item.test.ts` and `npx playwright test tests/e2e/checkout-holds.spec.ts --project=chromium`. The coordinator suite uses serialized, rollback-capable storage and mocked Stripe; the browser suite covers English/Spanish mobile fields, extensions, expiry/reacquisition and the retained 5% tip. It also verifies that automatic payment appends below the original editable fields, preserves the form and focus, scrolls only the drawer to ready payment fields (including reduced-motion mode), cancels stale responses after edits during preparation, refreshes completed details safely, and blocks replacement payments after uncertain cancellation. The public gateway test checks origin/capability, canonical metadata and same-intent reuse. These are separate from real-provider 3DS/processing/cancellation and deployed webhook acceptance. `APP_MODE=test` exercises new attempt reservations; only the legacy no-attempt helper skips them. Run the complete pre-merge gate with the preview stack stopped so its isolated Worker can own port 8989.

ZIP-edit regressions change `87048` to `10467` after payment is ready, pause on empty/partial/invalid ZIPs, and verify that no invalid tax or payment request is sent, address fields retain their identity/values/focus, and tax and Pay totals refresh after completion. Both `NM` and spelled-out `New Mexico` autofill values are covered. Street-edit cases clear and retype required shipping and billing addresses after payment is ready, verify preparation waits while incomplete, and assert both the replacement request and final Stripe confirmation use the corrected street. `tests/unit/tax.test.ts` separately verifies the real configured tax engine resolves the edited ZIP before selecting a provider.

Podman's Jekyll preview serves generated files from `/tmp/store-jekyll-site` inside the container. `_site` remains excluded explicitly, so older host build output is neither watched nor published when using this alternate destination. This prevents cloud-synced `_site` renames/removals from breaking the live preview. Production/static build destinations are unchanged.

## Pay what you want

`tests/unit/pay-what-you-want.test.ts` covers amount bounds and tampering, catalog
policy, coupon exclusion in mixed carts, tips, tax/order snapshots, confirmation
email amounts, hashing, admin serialization and preview. `checkout-holds.test.ts`
exercises the same signed webhook and same-intent retry fixture for a contribution
and a ticket, including a consented reminder's selected-amount snapshot.
`cart-pending-item.test.ts` covers chosen-amount persistence and replacement.
`tests/e2e/contribution.spec.ts` covers English/Spanish presets, custom cents,
keyboard controls, reload, checkout payload, mobile layout and 200% text.
The admin browser suite covers creating the pricing mode through Products.
These use synthetic payment/provider fixtures; they do not prove live charges or
email delivery. Run `npm run test:premerge` before release.


## Shared checkout regression coverage

Platform `packages/site-shell/test/checkout-utils.test.js` characterizes shared
email/ZIP readiness, debouncing, A → B → A response races and first-only reveal.
Platform tax-core tests verify postal aliases, unknown/stale coverage, integer
component allocation and updater validation. Consumer `platform-pin.test.ts`
checks the immutable commit, package versions and consumed sources.

Store's `checkout-holds.spec.ts` and `address-consistency.spec.ts` exercise
immediate-payment preparation, editable address/email changes, tax refresh,
field/focus/scroll preservation, optional city correction and safe failure
recovery on desktop/mobile. The shared extraction must continue passing these
alongside free orders, RSVP, inventory holds and confirmation tests.

### Early Stripe regression coverage

Sidecar tests cover instance reuse between warmup and payment mounting, separation
by public key/locale, and retries after a failed warmup. Platform tests characterize
concurrent loading, failed-tag removal and failed-initializer eviction.
Store payment browser cases assert zero initialization during catalog browsing,
one instance after opening the paid cart, no PaymentIntent or Element before
complete details, and reuse of that instance during immediate-payment checkout.

## Daily product reports

`npx vitest run tests/unit/product-reports.test.ts tests/unit/email-outbox.test.ts tests/unit/local-catalog-sync.test.ts`
covers local-day/DST boundaries, confirmed paid and free orders across fulfillment
types, variants and mixed carts, stored discounts, recipient validation,
Create/Edit serialization, empty-day suppression, delayed ticks, partial enqueue
retry, recipient removal before delivery, lifetime cutoff and legacy imports,
order counting across variants, separate currency totals, CSV formula protection
and UTF-8 quoting, complete attachments with bounded inline rows, compatibility
with older queued jobs, and HTML/plain-text rendering.
`tests/e2e/admin-dashboard.spec.ts` exercises recipient additions/removals in both
Create and Edit at 320, 390, and 1280 pixel widths, including long addresses,
keyboard entry and accessibility.
All fixtures are synthetic and rendering uses capture/dry-run mode; these tests
send no real email. Run `npm run test:premerge` before release.


Software management adds localized private-order/admin browser contracts in
`software-management.spec.ts` and route/provider recovery contracts in
`software-management.test.ts`. Refund retry tests preserve the request ID after
an interrupted response; setup tests cover ownership, serialized duplicate
completion, superseded sessions, partial provider failures and safe redirect
origins. The provider probe uses only test-mode objects and dry-run email.

Isolated Podman test state now also requires an isolated site configuration.
The test stack sets `STORE_ISOLATED_TEST_CONFIG=true` and uses internal pod URLs
(4000/8787), ignoring the machine-local Jekyll override. Default manual development
retains `_config.local.yml`. The local-config hook respects explicitly supplied
config overlays. Never edit local preview URLs merely to make the gate pass;
`playwright-test-config.test.ts` exercises both precedence paths and the stack
readiness tests reject a test Worker paired with a non-isolated site.

For the pre-launch software recovery slice, run
`npm run restore:rehearse:software -- --evidence=/private/tmp/software-restore.json`.
It uses actual isolated Store/licensing Workers and synthetic provider records,
then the existing age archive and verification tools. It requires the sibling
licensing checkout/dependencies (or `LICENSING_REPO`) and `age`/`age-keygen`, uses
no production credentials, and keeps paid checkout disabled. See
`docs/BACKUP_RESTORE.md` for the distinction between this local proof and live
quiescence, archive-copy and recovery acceptance.
