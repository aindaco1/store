# Project Overview

Store is Dust Wave's static-first commerce layer for products, tickets, RSVPs, digital downloads, and services. It succeeds `aindaco1/dust-wave-shop` and replaces Snipcart with a first-party cart, Cloudflare Worker API, Stripe checkout, fulfillment, and admin workflow.

Current release: `v1.5.0`. See the [release notes](https://github.com/aindaco1/store/releases/tag/v1.5.0), [changelog](../CHANGELOG.md) and [upgrade checklist](release-evidence/v1.5.0.md). The [roadmap](ROADMAP.md) covers current capabilities and future work.

## Architecture

- Jekyll renders the public storefront.
- `_products/` is the catalog source.
- `api/products.json` exposes public product data.
- `api/add-ons.json` exposes optional add-on suggestions.
- `worker/src/generated/catalog-snapshot.js` is the Worker-side catalog snapshot.
- Cloudflare Worker validates carts, creates order drafts, applies coupons, handles Stripe webhooks, serves fulfillment actions, sends email, runs reminder cron tasks, and powers admin.
- KV stores order, admin, inventory override, coupon, lookup, reminder, audit, rate-limit, and observability state.
- R2 stores production digital downloads and reusable download-library files.
- Durable Objects serialize SKU inventory reservations and commit/release transitions.
- `GET /api/store/inventory` exposes a sanitized, briefly cached confirmed-availability projection to inventory-tracked public pages. Static counts remain the failure fallback, and reservation-aware checkout remains authoritative.
- GitHub-backed writes publish `_config.yml`, `_products/*.md`, and product/media assets in production; local dev can use the local repo sidecar instead.

The [software licensing pilot](SOFTWARE_LICENSING.md) uses the Store checkout and private order pages in test mode. Store owns billing, grant requests and email delivery. A separate licensing service owns access and activation. Production software sales are disabled.

## System map

Follow a SKU across both build paths. The public JSON is useful for diagnosing
what a shopper saw. The Worker makes its price decision from the generated
catalog included in its own release.

```mermaid
flowchart TB
    Repo["_products and _config.yml"] --> Site["Jekyll, Liquid and Sass"]
    Repo --> Gen["Ruby catalog generator"]
    Site --> Pages["GitHub Pages and public JSON"]
    Pages --> Cart["Browser cart"]
    Gen --> Worker["Cloudflare Worker"]
    Cart -->|items and destination| Worker
    Worker -->|reserve and commit| DO["Inventory Durable Object"]
    Worker -->|create intent| Stripe
    Stripe -->|signed payment event| Worker
    Rates["Reviewed Platform tax data"] -->|bundled at release| Worker
    Worker --> KV["Orders and delivery state in KV"]
    Worker --> R2["R2 download objects"]
    KV --> Mail["Email outbox and Resend"]
```

| Boundary | What to inspect |
| --- | --- |
| Public catalog | [Product JSON](../api/products.json), [add-ons](../api/add-ons.json) and [cart](../assets/js/cart-provider.js). The browser submits identifiers, choices and quantities. |
| Checkout | [Catalog validator](../worker/src/catalog.js), [coupons](../worker/src/coupons.js), [tax](TAX.md) and [shipping](SHIPPING.md). Preview and final validation can occur at different times. |
| Scarce stock | [Checkout coordinator](../worker/src/checkout-coordinator.js) runs inside the [inventory Durable Object](../worker/src/tier-inventory-do.js). The [public projection](../worker/src/store-inventory-projection.js) can lag reservations. |
| Money and access | [Payment integrity](../worker/src/payment-integrity.js), [reconciliation](../worker/src/store-payment-reconciliation.js) and [orders](../worker/src/orders.js). Confirmed state gates fulfillment. |
| Communication | The [outbox](../worker/src/email-outbox.js) records delivery attempts. [Event registration](../worker/src/event-registration.js) and [daily product reports](../worker/src/product-reports.js) use order data for separate purposes. |
| Private operations | [Admin authentication](../worker/src/admin-auth.js) checks access. [Admin reads](../worker/src/admin-store-read-model.js) use a [cache policy](../worker/src/workers-cache-policy.js). A cached report cannot settle a payment or reserve stock. |

The [Worker guide](../worker/README.md) lists routes and bindings. The
[data inventory](../config/store-data-inventory.json) records what must be
protected and recovered. Product media belongs in the repository. Private
download bytes belong in R2, and the order determines who can access them.

## Shared Foundations and Ownership

The [Platform pin test](../tests/unit/platform-pin.test.ts) records the exact
Platform commit and package versions. This checkout pins Dust Wave Jekyll Template
`v0.1.0` at exact commit `351281a5aec60fa85653a3d23391e66fb860aae6`.
Platform supplies characterized Worker, admin, browser, design, build, release,
shipping, tax, inventory, media, and test primitives. The Jekyll Template owns
17 manifest-bound source-upgrade files whose runtime copies remain checked in.

Store owns the [catalog and coupon fields](../assets/js/store-admin-fields.js).
The dashboard supplies labels, field behavior and media URL resolution. Admin
Shell handles multi-item inputs, tabs, block editing and dirty controls. Coupon
Core receives the eligible subtotal in cents and either a fixed discount in
cents or a percentage in basis points. Store owns eligibility and allocation.
Use the shared discount cases before changing either side.


Store still owns its catalog and order models, routes, storage, content,
localization, templates, credentials, provider policy, builds, deployment, and
rollback. Neither shared repository follows a moving branch at build time.

Verify the pins and generated/source copies with the [shared-dependency checks](TESTING.md#shared-dependency-checks).

## Source Layout

- `_products/` - repo-backed product catalog.
- `api/products.json` and `api/add-ons.json` - static public catalog endpoints.
- `_includes/product-card.html` and `_includes/product-taxonomy.html` - public product markup and derived filters.
- `assets/js/cart-provider.js` - first-party cart, checkout, shipping/tax preview, coupon, add-on, and reminder-consent runtime.
- `worker/src/event-registration.js` - shared RSVP registration schema normalization, submission validation, and stored snapshot bounds.
- `assets/js/admin-dashboard.js` - admin dashboard client.
- `worker/src/index.js` - Worker routes, checkout, admin, fulfillment, cron, and observability.
- `worker/src/email-outbox.js`, `worker/src/payment-integrity.js`, and `worker/src/store-payment-reconciliation.js` - durable notification delivery and minimized payment/reconciliation evidence.
- `_data/media-optimization-manifest.json` and `worker/src/media-catalog.js` - rebuildable repository media metadata and shared classification/budget rules.
- `worker/src/admin-store-read-model.js`, `worker/src/workers-cache-policy.js`, and `worker/src/workers-cache-telemetry.js` - shared order snapshot, cache policy, and privacy-safe telemetry contracts.
- `worker/src/generated/catalog-snapshot.js` - generated Worker catalog snapshot.
- `assets/js/store-product-options.js` and `worker/src/store-inventory-projection.js` - public product-control synchronization and the sanitized confirmed-availability projection.
- `worker/src/tier-inventory-do.js` - reservation-aware SKU inventory coordinator.
- `worker/src/coupons.js` - coupon normalization, storage, and discount application.
- `worker/src/local-repo-service.mjs` - local admin publish sidecar for dev.
- `config/store-data-inventory.json` - canonical KV/R2/Durable Object backup and restore classification.
- `scripts/store-backup.mjs`, `scripts/store-restore.mjs`, `scripts/recovery-reconciliation.mjs`, `scripts/backup-readiness.mjs`, and `scripts/backup-retention.mjs` - guarded snapshot, restore/readback/cleanup, reconciliation, readiness, and retention tooling.
- `_config.yml`, `_config.local.yml`, and `_data/i18n/` - canonical settings, machine-local overrides, and shared translated copy.
- `es/` and `_includes/storefront-home.html` - Spanish page shells and shared English/Spanish home rendering.
- `assets/js/order-lookup.js` and `assets/js/order-success.js` - localized customer order runtimes.
- `worker/src/catalog.js` and `worker/src/orders.js` - catalog validation, order drafts, and fulfillment shaping.

## Current Catalog

Check the revision you are working on. These commands read the tracked product
sources and the generated Worker catalog without contacting a provider.

```bash
git ls-files '_products/*.md' | wc -l
node --input-type=module <<'JS'
import snapshot from './worker/src/generated/catalog-snapshot.js';
const counts = {};
for (const product of snapshot.products) {
  const type = product.fulfillment_type;
  counts[type] = (counts[type] || 0) + 1;
}
console.table(counts);
JS
```

The source count includes archived files. The [generator](../scripts/generate-catalog-snapshot.rb)
skips `status: archive`. A product can have several variant SKUs, so file, SKU
and available-unit counts answer different questions. For an individual item,
compare its `identifier` and variant `sku` across the source, built
`_site/api/products.json` and Worker snapshot. Availability still depends on
the inventory coordinator. Use the [catalog workflow](WORKFLOWS.md#catalog-workflow)
when an edit has reached only one output.

Current product front matter still uses `category: dustwave` and `category: fronteras` as collection-compatible legacy values. `_includes/product-taxonomy.html` maps those values to Store collections and derives merchandising categories from fulfillment/type/shipping metadata.

## Migration Context

Store succeeds the old DUST WAVE Snipcart shop while keeping the repo-backed catalog source.

- `_products/*.md` remain the editable product catalog.
- `identifier` is the Store product ID; explicit `sku`, `fulfillment_type`, `status`, `shipping_preset`, `tax_category`, `inventory_tracking`, and `inventory` fields now drive checkout validation. RSVP products may opt into named attendees, deadlines, party limits, and custom questions through the existing repository-backed `event_details.registration` block documented in [RSVP.md](RSVP.md).
- Shirt sizes and other options use explicit variants with their own SKU, price, and inventory values.
- Public buttons use `store-add-item`; Snipcart `data-item-*` markup is not part of the Store runtime.
- Pages CMS and archive/unarchive workflows are replaced by the Store admin dashboard and product status publishing.
- Imported catalog inventory values should be treated as placeholders until live baselines are entered in admin.

## Local URLs

See [contributor setup](CONTRIBUTING.md#local-setup) for startup, service URLs, and configuration synchronization.

## Production URLs

- Storefront: `https://shop.dustwave.xyz`
- Worker: `https://checkout.dustwave.xyz`

## Production Operations

- Workflows and deployment: [WORKFLOWS.md](WORKFLOWS.md)
- Testing and smoke checks: [TESTING.md](TESTING.md)
- Backup and restore runbook: [BACKUP_RESTORE.md](BACKUP_RESTORE.md)
- Downloads: [DOWNLOADS.md](DOWNLOADS.md)
- Admin operations: [DASHBOARD.md](DASHBOARD.md)
- RSVP registration and event operations: [RSVP.md](RSVP.md)
- Current capabilities and future work: [ROADMAP.md](ROADMAP.md)

## Guardrails

- Do not reintroduce Snipcart.
- Keep Store checkout server-authoritative.
- Keep admin mutations CSRF-protected.
- Keep inventory and digital downloads in the Worker-controlled path.
- Prefer deleting old compatibility paths over preserving unused shims.
- Run the [ethical risk review](ETHICAL_RISK.md) before shipping changes that alter customer data collection, admin access, checkout/payment behavior, marketing/reminders, analytics, public tokens, automation, or other surfaces where misuse or second-order harm is plausible.
