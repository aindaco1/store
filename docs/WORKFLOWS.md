# Workflows

Store uses a static storefront with Worker-owned checkout, inventory, fulfillment, and admin mutations. Visitors do not need accounts. Admins use magic-link authentication.

## Core Principles

- Static product browsing stays cheap and cacheable.
- The Worker owns every price, tax, shipping, inventory, and fulfillment decision that affects money or access.
- Stripe handles payment collection through PaymentIntents.
- Free RSVP-style orders do not require Stripe.
- Coupons are stored in KV and applied server-side before tax, shipping, and optional tip calculations.
- Product catalog changes are GitHub-backed and reviewable in `_products/*.md`.
- Digital files live in `STORE_DOWNLOADS` R2 and are served through signed Worker routes.
- Confirmed digital download entitlements do not expire unless an admin explicitly revokes access; signed fulfillment links remain short-lived.
- Store admin mutations use `store_admin_session` plus `x-store-admin-csrf`.
- Public Spanish shells share the same Store workflows as English routes; creator/customer-authored content is not auto-translated.
- Customer/admin data collection, marketing/reminder sends, analytics, automation, public token/link changes, and external provider additions require an [ethical risk review](ETHICAL_RISK.md) before merge.

Scheduled operational evidence includes **Workers Cache Evidence** nightly, **Recovery Readiness** weekly, **Production Posture** weekly, **Localization Review** monthly, and the protected quarterly recovery preflight. Production Posture synchronizes the repository's production-shaped Worker configuration inside its disposable checkout, prefers canonical production origins for provider probes, and treats required secret names, bindings, origins, and runtime configuration as its pass/fail configuration gate. Optional Stripe, Resend, and USPS API checks without workflow credentials are recorded as `manual` / not run rather than inferred failures or inferred passes; an attempted provider check that returns an explicit failure remains actionable. The workflow opens or updates a sanitized issue on actionable drift and never mutates deployed runtime configuration or provider state. Localization Review produces a human-review packet without asserting translation approval.

## Ethical Risk Review Workflow

Use [ETHICAL_RISK.md](ETHICAL_RISK.md) when a workflow change could surprise users, expose sensitive data, alter access, automate a decision, increase interruption, or create a new abuse path.

Record the outcome in the PR or release evidence:

- touched surfaces
- applicable risk lenses
- mitigations and tests
- residual risk owner/date, or `N/A` with a reason

## Catalog Workflow

1. Add or edit a product in `_products/*.md`, or use **Admin -> Products**.
2. Each product has explicit Store fields:
   - `identifier`
   - `sku`
   - `name`
   - `price`
   - `fulfillment_type`
   - `status`
   - `shipping_preset`
   - `tax_category`
   - `inventory_tracking`
   - `inventory`
   - optional `variants`
   - optional `download.file_key`
   - optional event metadata for ticket/RSVP products
   - optional `event_details.registration` for RSVP windows, party limits, names, and scoped questions
3. `scripts/generate-catalog-snapshot.rb` generates the Worker catalog snapshot.
4. The storefront renders product cards and detail pages from the Jekyll collection.
5. The Worker validates cart payloads against the generated catalog snapshot.

For a local source change, run `npm run sync:worker-config` from the root.
It updates the Worker configuration and regenerates its catalog. Inspect
`git diff -- worker/wrangler.toml worker/src/generated/catalog-snapshot.js`
for accidental local overrides. Build the site using [contributor setup](CONTRIBUTING.md#local-setup)
and compare the [same identifier and SKU](PROJECT_OVERVIEW.md#current-catalog)
in both outputs. Edit the source and regenerate when a field is wrong.

## Cart Workflow

1. Visitor picks a variant and quantity.
2. `assets/js/store-product-options.js` updates displayed price, button total, and cart payload fields.
3. The Store cart runtime stores browser cart state under Store-owned keys.
4. The cart drawer shows canonical line items and checkout controls.
5. Shopper-entered coupon codes are carried with the cart intent but validated only by the Worker.
6. Opted-in checkout reminder consent is stored with the draft when checkout starts.
7. Heavy cart runtime files lazy-load only after cart state or user intent.
8. Configured RSVP names and answers remain in memory until checkout submission; only the non-sensitive form schema may be persisted for cart recovery.

## Coupon Workflow

1. Admin creates or edits a coupon in **Coupons**.
2. Worker stores normalized coupon records at `store-coupons:v1` in `STORE_STATE`.
3. The browser submits a coupon code with cart validation and checkout intent payloads.
4. Worker rejects invalid, inactive, expired, duplicate, or ineligible coupons.
5. Valid discounts reduce eligible line-item subtotal before tax, shipping, and platform tip.
6. Confirmed order records and emails include the applied coupon snapshot and discount amount.

## Checkout Workflow

1. Browser posts cart data to:

   ```text
   POST /api/cart/validate
   ```

2. The Worker returns canonical line items, totals, tax, shipping, fulfillment metadata, and inventory status.
3. Browser starts checkout through:

   ```text
   POST /api/checkout/intent
   ```

4. For tracked tickets the explicit Checkout action can already have established
   a hold before the shopper supplies contact details. The [checkout coordinator](../worker/src/checkout-coordinator.js)
   serializes the attempt and inventory updates. Adding something to the cart
   alone does not reserve it.
5. The Worker freezes the validated draft and, for a paid order, its Stripe
   request. A retry reuses the attempt. If consent was given, a separate
   checkout reminder can be queued.
6. A paid checkout presents the Payment Element. For a zero total, **Complete
   order** skips Stripe, commits the inventory checkpoint and persists the
   confirmed order. The [hold contract](CHECKOUT_HOLDS.md) describes recovery
   if persistence is interrupted.
7. The return page at `/order-success/` reads a token-scoped summary. A successful
   browser redirect alone grants no fulfillment. Treat the full URL as private.

## Payment Settlement

Stripe webhooks are the source of truth for paid order confirmation.

See [PAYMENT_PROCESSOR.md](PAYMENT_PROCESSOR.md) for setup, Stripe webhook, PaymentIntent, and reconciliation details.

Webhook settlement validates:

- order token
- PaymentIntent id
- amount
- currency
- stored order hash
- payment status

On success, the Worker:

- marks the order confirmed
- commits inventory reservations
- stores Stripe financial snapshots when available
- sends the Store order confirmation email
- sends super-admin order notifications
- indexes confirmed order email hashes for customer lookup
- queues event reminder records when applicable
- clears pending abandoned-checkout reminders for the completed order
- exposes fulfillment actions through the token-scoped order summary

On failure, the Worker:

- marks the order `payment_failed`
- releases inventory reservations
- keeps the order summary private and no-store

## Fulfillment Workflows

### Physical Products

- Store checkout captures shipping details.
- Worker calculates shipping/tax from configured providers and fallbacks.
- Admin Orders shows physical fulfillment rows.
- CSV export supports fulfillment handoff.

### Digital Downloads

- Product front matter sets `download.file_key`.
- Admin Downloads verifies whether the object exists in `STORE_DOWNLOADS`.
- Admin Downloads can upload or replace the R2 object.
- Confirmed order summaries show signed download actions.
- Signed links expire, but the buyer's confirmed entitlement remains active unless an admin revokes it from Orders.
- Download responses are token-scoped and no-store.

### Tickets And RSVPs

- Product front matter carries event metadata.
- Configured RSVP registration may add open/close timestamps, party limits, contact/attendee names, and party- or attendee-scoped questions. The Worker re-resolves and validates the current definition before confirmation.
- Confirmed order summaries expose QR/check-in actions.
- Admin Orders shows attendance totals, grouped event rows, attendee search, and attendee CSV export.
- Named registrations expose historical response review and one check-in control per attendee; legacy registrations retain item-level check-in compatibility.
- Ticket/RSVP check-in writes through:

  ```text
  POST /admin/store/orders/check-in
  ```

### Order Lookup

- `/orders/` lets customers request a secure order lookup email.
- `POST /api/orders/lookup` always returns generic copy.
- Matching confirmed orders are indexed by email hash under `store-order-email:*`.
- Lookup emails contain short-lived `store-order-lookup:*` tokens.
- `GET /api/orders/lookup?token=...` consumes the token before returning order links.
- `/es/orders/` uses the same API and tokens with localized page/runtime copy.

### Abandoned Checkout Reminders

- Checkout reminder emails are opt-in only.
- Pending records use `abandoned-cart:*` keys.
- Sent markers, suppression records, queue state, and health summaries use `abandoned-cart-sent:*`, `abandoned-cart-suppressed:*`, `abandoned-cart-queue:v1`, and `abandoned-cart-health:v1`.
- Public signed links support resume and unsubscribe through `/abandoned-cart/resume` and `/abandoned-cart/unsubscribe`.
- Admin Marketing shows queue health and can suppress or unsuppress reminder emails.

### Event Reminders

- Confirmed ticket/RSVP order items with valid event start times queue reminders.
- Current offsets are 1 week, 1 day, 6 hours, and 1 hour before the event.
- Queue and sent records use `store-event-reminder:*`, `store-event-reminder-sent:*`, and `store-event-reminder-queue:v1`.
- The Worker cron processes due reminders and retries failures with bounded backoff.

## Troubleshooting an order

Work from a redacted order reference and timestamp. Keep customer addresses,
full order links, download signatures and provider payloads out of tickets
and CI logs. Use the dashboard for private evidence.

| Symptom | First check | Next decision |
| --- | --- | --- |
| Sold-out result after a positive storefront count | Compare the precise SKU, variant and [reservation state](CHECKOUT_HOLDS.md). | Give a live hold time to resolve. A cached count cannot authorize a second reservation. |
| Payment appears successful but the page is pending | Compare the saved order with signed webhook processing and [reconciliation](PAYMENT_PROCESSOR.md). | Resolve the existing intent before any retry. Keep stock pinned while the provider outcome is uncertain. |
| Free RSVP has no Stripe event | Check the confirmed order, reservation checkpoint and [attendee records](RSVP.md). | Follow the free-order path. A missing Stripe event is expected. |
| Confirmed download is inaccessible | Check the product file key, entitlement and matching [R2 object](DOWNLOADS.md). | Distinguish an expired signed URL from revoked access before reissuing a link. |
| Confirmation email is missing | Find the order first, then inspect [outbox state and suppression](EMAIL.md). | Retry only the failed delivery through the supported workflow. Never replay checkout to send mail. |
| Tax looks like a state rate | Check destination, `coverage`, `sourceUpdatedAt` and `dataVersion` on the quote. | [Tax coverage](TAX.md) explains effective dates, ambiguous ZIPs, local limits and collection policy. Preserve the recorded order amount. |

## Inventory Workflow

Inventory starts with the configured product value from `_products/*.md`.

Imported product counts should be treated as placeholders until live baselines are entered.

Admin Inventory actions:

- **Set**: replace the effective baseline
- **Add**: restock by quantity
- **Reset**: remove override and return to catalog default

Effective availability combines:

- configured catalog inventory
- admin baseline override
- committed claims in the SKU inventory Durable Object
- active checkout reservations

The checkout path consults the reservation-aware coordinator before committing scarce SKU quantities. Historical imports remain available to order reporting and payment reconciliation, but they never decrement current availability or seed claimed inventory during recovery.

## Admin Publishing Workflow

### Product Publish

1. Admin edits a product, applies a bulk status, or arranges product rows in
   **Products**.
2. Status changes remain pending until the existing visible action is used:
   **Activate product**, **Save as draft**, **Archive product**, or **Mark sold
   out**. Reordering remains local until **Save order** is used.
3. Browser submits the matching existing endpoint:

   ```text
   POST /admin/store/products/publish
   POST /admin/store/products/bulk-publish
   POST /admin/store/products/order
   ```

4. Worker validates the requested fields, targets, variants, or product order.
5. Worker patches the matching `_products/*.md` file or files through GitHub.
6. Worker records an audit event and dispatches **Deploy Production** with the
   full saved commit SHA. Its `prepare-media` job uses the existing optimizer to
   prepare new, changed, missing, or stale media referenced by `_products/`.
   Uploaded source bytes are preserved. The job commits derivatives, product
   video-reference updates, and rebuildable manifest metadata automatically,
   then passes the resulting immutable SHA to both build and deploy jobs.
   The prior public catalog remains unchanged if media preparation fails.
7. The dashboard queries the authenticated, private/no-store deployment-status
   route for the run whose `Deploy <commit SHA>` title identifies that saved
   input, even if the branch advances before dispatch. The shared controller
   reports **Saved → Media → Deploying → Deployed**, including media/build job
   state and elapsed time. In an open editor this status sits in the sticky
   publish header. Failed preparation can be retried through the same publish
   action, including when product text is unchanged.
8. Only a successful matching run triggers the product-list refresh. At that
   point Active is public and inventory-aware; Draft and Archived are omitted
   from public listings and unavailable to checkout; and Sold out stays public
   but unavailable to purchase. Product order saves keep the arranged rows on
   screen until this refresh. Failure leaves the saved repository change and
   prior deployed list visibly distinct and provides the GitHub run link when
   known.

### Product Image Upload

1. Admin uploads or pastes an image path.
2. Worker commits image files under:

   ```text
   assets/images/products/
   ```

3. The dashboard retains uploaded image bytes in memory for the image field,
   media browser, and sandboxed product preview. Form data still contains only
   canonical repository paths; the preview cache ends on reload or sign-out.
4. Admin publishes the product to persist the selected image path and prepare
   its media before deployment. Uploads alone do not launch competing optimizer
   PRs. Replacing media at the same path also enables publishing.

### Download Library

1. Admin uploads reusable files in **Downloads**.
2. Worker writes files to `STORE_DOWNLOADS` through `POST /admin/store/downloads/create`.
3. Admin attaches a file key to a digital product or digital variant from the product editor.
4. Attached objects can be replaced through `POST /admin/store/downloads/upload`.
5. Unattached or retired library objects can be deleted through `POST /admin/store/downloads/delete`.

### Settings Publish

Settings publish writes GitHub-backed config changes and triggers deploy. Runtime-only user edits save directly to KV and do not deploy the site.

## Admin Auth Workflow

1. Admin enters email at `/admin/` or `/es/admin/`.
2. Worker rate-limits and optionally verifies Turnstile.
3. Worker sends a Resend magic link.
4. Browser exchanges token for `store_admin_session` and CSRF token.
5. Mutating admin requests send `x-store-admin-csrf`.
6. Limited admins are authorized by `accessScopes`, with `store` as the Store dashboard scope.

Super-admin order notification emails use this same exchange but are source-tagged as order notifications. Those links open `tab=store-orders`, expire after 5 minutes, are consumed on first successful exchange, and create a 30-minute admin session. They remain bearer links until consumed or expired, so forwarded unused emails can still delegate access.

New-admin access emails also use this exchange and open `tab=store-orders` directly. Their links use the standard 15-minute login lifetime, are consumed on first successful exchange, and re-check the current admin-user list before creating a session. Removing an invited user before redemption therefore invalidates the link. An expired invitation can still use the normal email magic-link flow.

## Worker Storage Map

| Key / Binding | Purpose |
|---------------|---------|
| `orders:<orderToken>` | Store order draft and final order state |
| `store-inventory-overrides:v1` | Admin SKU baseline overrides |
| `store-inventory:v1:*` | Derived inventory projections synced by the Durable Object |
| `store-coupons:v1` | Admin-managed coupon definitions |
| `store-order-email:*` | Confirmed order lookup index by customer email hash |
| `store-order-lookup:*` | Short-lived customer order lookup tokens |
| `abandoned-cart:*` | Opt-in checkout reminder queue records |
| `store-event-reminder:*` | Event reminder queue records |
| `observability:*` | Bounded webhook/performance summaries and recent events |
| Store SKU Durable Object | Reservation-aware SKU inventory coordination |
| `STORE_DOWNLOADS` | Digital download R2 objects |
| `store-admin-users:v1` | Runtime admin users |
| `admin-store-marketing-referrals:v1` | Saved referral/UTM links |
| `store_admin_session` | Admin session cookie |
| GitHub contents API | `_products`, `_config.yml`, and product media publishing |

Store KV state should stay inside the documented order, inventory, coupon, admin, audit, lookup, reminder, marketing, observability, rate-limit, and email keys.

Super admins can export recent admin mutation audit events from **Settings -> Store readiness**. The CSV is backed by bounded `store-admin-audit:` KV listing and is intended for production operational review, not permanent retention.

Store admins can export an order reconciliation CSV from **Settings -> Store readiness**. It is one row per order and flags amount, currency, and payment/order status mismatches for production review.

## Public Route Workflow

Default Store routes:

- `/`
- `/es/`
- `/products/:slug/`
- `/es/products/:slug/`
- `/terms/`
- `/es/terms/`
- `/orders/`
- `/es/orders/`
- `/order-success/`
- `/es/order-success/`
- `/api/products.json`
- `/api/add-ons.json`

Inventory-tracked home and product pages make one non-blocking read from the Worker route `GET /api/store/inventory`. The route sanitizes the existing Durable Object-synced `store-inventory:v1:store` KV projection to per-SKU confirmed availability, uses a short public cache, and does not poll or call the coordinator. The static catalog count remains the no-JavaScript/network-failure fallback; cart validation and checkout remain authoritative and include active reservations.

Public document prefetch is intentionally narrow:

- allowed: home, Terms, and product detail pages, including localized public equivalents
- blocked: admin, checkout, cart, order-success, API, Worker, tokenized, external, and sensitive-query links

## Local Development Workflow

Follow [contributor setup](CONTRIBUTING.md#local-setup) for host/Podman startup and service URLs, and [configuration synchronization](CONTRIBUTING.md#configuration-and-product-changes) after catalog or settings edits. Use [Testing](TESTING.md) for commands and coverage, and the [merge smoke checklist](MERGE_SMOKE_CHECKLIST.md) for release sign-off.

### Media optimization workflow

Repository sources under `assets/images/`, `assets/videos/`, and `assets/audio/` remain authoritative. `scripts/optimize-media.mjs` deterministically rebuilds `_data/media-optimization-manifest.json`, compresses/generates applicable derivatives, records intentionally skipped larger output, and fails checks on stale metadata or broken references.

```bash
npm run media:manifest
npm run media:optimize:check
```

Lossless source optimization requires FFmpeg and compares decoded RGBA frame
hashes before replacing a smaller candidate. Media Core 0.5.0 normalizes equivalent
sample aspect ratios without hiding pixel, dimension or timing changes. A failed
decode or mismatch preserves the source and removes the candidate; without FFmpeg,
source optimization is skipped. Product publication continues to preserve sources.

Product publication runs `node scripts/optimize-media.mjs --write --publish` before building or deploying. It checks all product references because the deployment publishes the full catalog; unattached uploads are not encoded. Source and derivative hashes detect replacements even at the same path or timestamp. A manifest-only rebuild cannot certify stale derivatives. Intentionally skipped larger output remains valid, and video references fall back to the source when its replacement WebM would be larger.

`scripts/commit-publish-media.mjs` verifies the original checkout and current publishing-branch SHA, allows only product/media/manifest changes, and performs a normal fast-forward push. A concurrent edit or branch policy rejection stops the run; it never forces a push or bypasses branch protection. Refresh and publish again after resolving the conflict. Forks that require PR-only changes must arrange an allowed publishing identity/policy before enabling automatic media incorporation.

Every build, including a manual release, runs the read-only `node scripts/optimize-media.mjs --publish-check` gate. Manual release refs must already contain prepared media. Settings uploads and explicit repair still dispatch **Optimize dashboard media** with `scope=changed`; reviewed super-admin repair may use `scope=all`. That workflow creates a reviewable PR and no longer runs on every asset push. The Worker does not transcode files or maintain a media database.

The repository must enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests**. Keep the default workflow token permissions read-only; the media workflow already declares its required `contents: write` and `pull-requests: write` permissions. The repository setting permits PR creation; it does not add an approval, merge, or deployment step to this workflow.

If **Optimize media** passes but **Open media optimization pull request** fails with `GitHub Actions is not permitted to create or approve pull requests`, check that repository setting. The generated commit may already be on `bot/media-optimization-<run-id>`. Review and recover that output through a PR. After correcting the setting, dispatch a new workflow run: re-running the old run reuses its branch name and can fail on a non-fast-forward push. `scope=changed` only processes media in the latest commit, so a later product-only commit will not regenerate derivatives from an earlier upload; recover those derivatives from the original bot branch or use the reviewed `scope=all` repair.

### Durable email workflow

See [Email delivery](EMAIL.md#durable-delivery) for the local background-send path, production outbox policy, and dry-run configuration.

With `EMAIL_OUTBOX_ENABLED=true`, confirmed order email and due event/abandoned-cart reminders enqueue deterministic `email-outbox:v1:*` work. The minute scheduler consults `email-outbox-queue:v1`, acquires per-job leases, freezes the Resend payload, sends with stable provider idempotency, and records acceptance/delivery independently of order truth. Signed `POST /webhooks/resend` events update minimized delivery/suppression evidence. Security-sensitive one-time-link and explicit test messages remain immediate.

### Payment reconciliation workflow

With `PAYMENT_RECONCILIATION_ENABLED=true`, scheduled work advances a daily cursor over the canonical admin order index in bounded batches and performs read-only Stripe PaymentIntent retrieval. It writes open/resolved discrepancy evidence, never scans the order namespace, and never mutates processor money. Super admins can invoke the same bounded operation through `POST /admin/store/reconciliation/run` with CSRF.

## Verify a release

| Evidence | What it establishes |
| --- | --- |
| A merge and green [Merge Smoke](../.github/workflows/merge-smoke.yml) | The reviewed change passed the pull request checks. |
| [Release Provider Evidence](../.github/workflows/release-provider-evidence.yml) on `main` | DNS and admin response-policy checks ran against the deployed service. This job does not ship the merge. |
| [Deploy Production](../.github/workflows/deploy.yml) | Check the requested ref, the commit actually built, the Worker deployment, both cache steps and Pages. A product publish can add a media preparation commit. |
| Public and private follow-up | Compare the product JSON and checkout validation for the changed SKU. Inspect authenticated readiness separately. A working storefront alone says nothing about webhook or email delivery. |

The build prepares the Jekyll artifact first. The deploy job checks out the
selected revision, synchronizes the Worker configuration and catalog, deploys
the Worker, then publishes Pages. If the job fails midway, record the last
successful step and the revision on each service. Verify compatibility before
retrying or selecting the previous known-good release. Code rollback leaves
orders, Stripe activity and fulfillment history intact.

## Deployment Workflow

Provision the [private admin fallback](SECURITY.md#private-admin-recovery)
before releasing. At the Worker variable limit, an existing installation can
replace the old public roster and set the secret atomically. Only for that
migration, place a single verified recovery address in the protected
`github-pages` environment secret `STORE_INITIAL_ADMIN_EMAILS`. Deploy the
reviewed revision, verify the new Worker binding and directory access, then
delete that temporary GitHub secret. Normal releases inherit the Worker
secret. Never copy a directory into workflow inputs.

All external Actions are pinned to full commit SHAs and updated through reviewed Dependabot pull requests. Every workflow declares explicit token permissions. The build job is read-only; only the deploy job receives Pages write and OIDC access, and the product media preparation job receives contents write access for its bounded commit, and the standalone repair workflow receives repository/pull-request write access for its bot branch and reviewable pull request.

Before a release or high-risk data/configuration change, start with metadata-only planning:

```bash
npm run backup:inventory:audit
npm run backup:plan
npm run backup:readiness
npm run restore:rehearse
```

Use `npm run backup:snapshot` for an operator-owned snapshot outside the repository. Remote metadata is opt-in; KV values, R2 objects, and admin exports additionally require exact acknowledgement plus age/GPG encryption and decryptability verification. Protected snapshots require complete R2 enumeration/downloads. `npm run backup:retention -- --root <path>` plans retention without deleting by default. `npm run restore:plan -- --snapshot <path>` verifies checksums and emits a no-write plan by default; preview R2 execution additionally requires `--preview-r2-bucket` with a bucket distinct from the captured source. Preview drills must run readback verification and exact-snapshot cleanup. Follow [BACKUP_RESTORE.md](BACKUP_RESTORE.md) for the additional production gates.

1. Merge catalog/settings/media changes.
2. Run release smoke and backup planning before tagging.
3. Dispatch the **Deploy Production** workflow from the protected default branch
   with `ref` set to the reviewed immutable release tag or commit. The workflow
   execution stays authorized by the `github-pages` environment while build and deploy
   use only the supplied reviewed ref. Admin product publishes additionally
   prepare media and use the resulting commit as described above.
4. The workflow builds Jekyll, minifies generated `_site` assets, synchronizes the Worker catalog, deploys the Worker to Cloudflare, purges known Workers Cache entries when `WORKERS_CACHE_PURGE_SECRET` is configured, deploys the static site to GitHub Pages, optionally purges the Cloudflare zone cache, and verifies the path-scoped admin `no-transform`/`no-store` response policy without privileged credentials.
5. The workflow audits deployed `robots.txt`, `sitemap.xml`, `sitemap.txt`, ordinary/Google Inspection responses, and every submitted public URL with bounded propagation retries.
6. Verify Stripe webhooks, Resend senders, USPS/tax config, `STORE_DOWNLOADS`, admin magic links, cron heartbeat, and readiness checks.

Merge Smoke dry-runs the production Worker. The production build checks the reviewed commit belongs to main and passes its exact SHA to the Worker deployment. For rollback, select the previous known-good commit on main. Use the [local Stripe listener](PAYMENT_PROCESSOR.md#stripe-webhooks) for tests.

Before production deploys that touch Worker bindings or runtime config:

- confirm `worker/wrangler.toml` production bindings point at production `STORE_STATE`, `RATELIMIT`, `STORE_DOWNLOADS`, and `STORE_INVENTORY_COORDINATOR` resources
- set production Worker secrets with `wrangler secret put`
- set `WORKERS_CACHE_PURGE_SECRET` to the same generated value in Cloudflare Worker secrets and GitHub repository secrets when deploy-time Workers Cache purge is enabled
- set `WORKERS_CACHE_EVIDENCE_SECRET` to the same dedicated value in Cloudflare Worker secrets and GitHub `production-observability` secrets; do not reuse the purge or admin secret
- set a read-only `CLOUDFLARE_ANALYTICS_API_TOKEN` for cache evidence and Worker-wide recovery traffic preflight
- keep Cloudflare deploy tokens in GitHub or local operator environments only, not Worker runtime config
- confirm DNS records for `shop.dustwave.xyz` and `checkout.dustwave.xyz`
- confirm the cron trigger remains enabled for background maintenance
- use `npm run deploy:worker` only for an explicit Worker-only manual deploy outside the production workflow

Deploy, nightly cache evidence, and protected recovery use the shared `production-operations` concurrency group. **Workers Cache Evidence** runs at `03:17 America/Denver`, reads Analytics Engine, and performs only a bounded metrics probe below its cache-read threshold. `WORKERS_CACHE_EVIDENCE_ROUTE` selects that one route. A consistently disabled, sanitized, correctly bounded probe is a successful `not_applicable`/`no_enabled_candidates` result only when Analytics Engine has no enabled candidate; during an experiment the variable must name the enabled candidate. **Recovery Readiness** runs at `03:43 America/Denver` each Sunday with synthetic data and read-only provider metadata. **Quarterly Recovery Operations** runs a Worker-wide Cloudflare invocation/error preflight at `04:17 America/Denver` on the first day of each quarter.

The quarterly captured-data job is disabled unless `RECOVERY_DRILL_ENABLED=true` and requires approval through `production-recovery`. Before enabling it, configure a dedicated age recipient/private identity, a fresh one-time `STORE_BACKUP_ADMIN_LOGIN_TOKEN`, a restricted `STRIPE_RECOVERY_READ_KEY` for live read-only comparison, an explicit preview R2 bucket, and the separate-account Cloudflare R2 archive contract: `STORE_RECOVERY_ARCHIVE_ACCOUNT_ID`, a `s3://<bucket>/store/...` secret URI, bucket-scoped Object Read & Write credentials, the matching credential-free R2 endpoint, region `auto`, provider `cloudflare-r2`, and a 400-day lock. The job installs `age` and verifies the AWS CLI v2 already supplied by GitHub's Ubuntu hosted runner rather than depending on the unavailable Ubuntu 24.04 `awscli` apt package. Supply the one-time admin token immediately before approval and delete the environment secret after use or expiry. The job fails before customer-data capture unless a non-sensitive canary uploads, reads back byte-identically, rejects deletion, and remains readable. It verifies the encrypted off-account upload, can write only preview KV/R2 through `scripts/protected-recovery-drill.sh`, reads every restored value/object back, and removes snapshot-owned preview data after success or partial failure. Detailed restore output remains temporary, the script has no production restore target or acknowledgement, and the encrypted GitHub artifact remains secondary evidence rather than long-term retention. A separately located operator machine or mounted encrypted drive can hold a second verified copy through `npm run backup:offsite`; the command requires a distinct filesystem device, exact acknowledgement, checksum readback, and optional age decryption verification.

The failed protected run `29265232580` stopped before capture because Ubuntu 24.04 has no apt installation candidate for `awscli`. The workflow fix is deliberately narrow: apt installs `age`, then `aws --version` proves the GitHub-hosted runner's AWS CLI v2 is available. Workflow regression tests prohibit reintroducing `sudo apt-get install -y age awscli`.

`npm ci` may report deprecation or unapproved-install-script warnings without failing. For this dependency set, `whatwg-encoding` is a development-only `jsdom` dependency; `esbuild` is used by the build/test toolchain; optional `fsevents` packages support macOS file watching; Worker `sharp` and `workerd` arrive through Wrangler/Miniflare; and `jsvat` arrives through the runtime `sales-tax` package. Do not blanket-approve lifecycle scripts merely to silence CI output. Review direct upgrades and lockfile diffs separately, keep `npm audit` at zero known vulnerabilities, and treat replacement of the unmaintained runtime tax dependency as its own compatibility/security change rather than bundling it into recovery workflow repair.

Production non-secret config should match the intended public domains and providers unless an operator intentionally changes them:

- `SITE_BASE=https://shop.dustwave.xyz`
- `WORKER_BASE=https://checkout.dustwave.xyz`
- `CORS_ALLOWED_ORIGIN=https://shop.dustwave.xyz`
- `TAX_PROVIDER=nm_grt`
- `SHIPPING_ORIGIN_ZIP=87120`
- `SHIPPING_ORIGIN_COUNTRY=US`
- `USPS_ENABLED=true`

## Production Operations

Keep these checks current in production and rerun them after checkout, fulfillment, catalog, admin, or settings changes:

- upload real digital objects to `STORE_DOWNLOADS`
- enter true inventory baselines
- test paid physical checkout
- test paid ticket checkout and check-in
- test free RSVP checkout and check-in
- test digital download fulfillment
- test admin product publish
- test admin download replacement
- test admin Store CSV export
- review the machine-translated Spanish Terms copy with legal/native-speaker review before treating it as final

External provider checks:

- Stripe production publishable/secret keys are configured and the production webhook endpoint is `https://checkout.dustwave.xyz/webhooks/stripe`.
- Keep test credentials and the Stripe listener signing secret local.
- Stripe webhook events include `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.canceled`.
- Resend sender domains and sender identities are verified for `ORDERS_EMAIL_FROM` and `UPDATES_EMAIL_FROM`.
- USPS live credentials are configured and the flat-rate fallback remains available if USPS is unavailable.
- New Mexico GRT behavior is verified for the production origin and destination cases.
- Active digital products have `download.file_key` values that resolve to real R2 objects or Worker-only fallback URLs.

When a product has a verified physical inventory count, add `inventory_baseline_source` or `inventory_verified_at` to its product front matter. This lets readiness checks distinguish a true zero-stock baseline from an untouched imported `0`. Use `inventory_tracking: false` for unlimited or made-to-order products.

## Rollback Workflow

If production smoke fails:

1. Stop new public traffic when possible by removing promotional links or DNS/cache exposure.
2. Revert the storefront deploy to the last known good GitHub Pages build.
3. Revert the Worker to the previous deployed version.
4. If checkout created bad order state, record the issue in KV notes or audit logs before deleting anything.
5. If inventory reservations are stuck, inspect the order token first, then release through the Worker-controlled path.
6. Do not rotate customer-facing order/download tokens unless a token leak is confirmed.

## Production Review

After material production changes and during the first day after release work:

- review Stripe payments against Store orders with the admin reconciliation CSV
- review Resend delivery and bounce events
- review **Settings -> Store readiness** for webhook activity, R2 readiness, inventory baselines, cron heartbeat, and catalog snapshot posture
- review abandoned-checkout and event reminder health after scheduled cron windows
- export Store orders CSV for fulfillment reconciliation
- export audit CSV for admin mutation review
- back up configured resource IDs, coupon/referral changes, manual inventory adjustments, and release notes using [BACKUP_RESTORE.md](BACKUP_RESTORE.md)
