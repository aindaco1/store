# Store

Store is Dust Wave's open-source, static-first commerce layer for products, tickets, RSVPs, digital downloads, and services. It succeeds [`aindaco1/dust-wave-shop`](https://github.com/aindaco1/dust-wave-shop) and replaces the old Snipcart flow with a first-party cart, Cloudflare Worker checkout API, Stripe PaymentIntents, fulfillment routes, and an admin dashboard.

## Current State

Current release: `v1.5.0`. See the [release notes](https://github.com/aindaco1/store/releases/tag/v1.5.0), [changelog](CHANGELOG.md) and [upgrade checklist](docs/release-evidence/v1.5.0.md).

Jekyll renders the storefront from repository-backed products. The Worker owns canonical pricing, inventory reservations, payments, orders, fulfillment, email, and private administration. Store uses pinned shared Platform and Jekyll Template components while retaining its own catalog, configuration, provider policy, deployment, and rollback authority.

Visitors can [share a product](docs/SEO.md#sharing-a-product) in English or Spanish and prepare artwork for Instagram. At checkout, [tax estimates](docs/TAX.md#reading-a-tax-estimate) identify when local rates may be missing.

Operators can review lifetime product sales in daily reports, compare order revenue by campaign channel, and set independent row limits on frequently used dashboard tables. Software licensing is available in an isolated test environment. See the [dashboard guide](docs/DASHBOARD.md), [product report details](docs/EMAIL.md#daily-product-reports), and [licensing pilot](docs/SOFTWARE_LICENSING.md).

- Storefront: [shop.dustwave.xyz](https://shop.dustwave.xyz).
- Checkout API: [checkout.dustwave.xyz](https://checkout.dustwave.xyz).
- [Project overview](docs/PROJECT_OVERVIEW.md): architecture, shared foundations, source layout, and catalog model.
- [Roadmap](docs/ROADMAP.md): current capabilities and future work.

## How an order moves through Store

A product edit produces two outputs. Jekyll publishes the product pages and
JSON that shoppers browse. A Ruby generator builds the catalog the Worker uses
to check prices, options and fulfillment. A visible price change is only half
the check. Compare the two outputs from the same revision.

| Task | Start here |
| --- | --- |
| Trace a product from Git through checkout | [System map](docs/PROJECT_OVERVIEW.md#system-map) and [catalog checks](docs/PROJECT_OVERVIEW.md#current-catalog) |
| Explain a held ticket or pending order | [Checkout holds](docs/CHECKOUT_HOLDS.md) and [payment settlement](docs/WORKFLOWS.md#payment-settlement) |
| Investigate a missing download, ticket or receipt | [Order troubleshooting](docs/WORKFLOWS.md#troubleshooting-an-order) |
| Change a shared dependency or run a focused check | [Test by change](docs/TESTING.md#choose-a-test-by-change) |
| Check which revision reached production | [Release verification](docs/WORKFLOWS.md#verify-a-release) |

## Local Development

Follow [contributor setup](docs/CONTRIBUTING.md#local-setup) to initialize the pinned submodules, install dependencies, and start the host or Podman stack. Use the [Podman guide](docs/PODMAN.md) for container setup and troubleshooting.

[Test commands and coverage](docs/TESTING.md) include focused checks and the full pre-merge gate. [AGENTS.md](AGENTS.md) defines repository-wide operating rules for coding agents.

## Documentation

The [documentation index](docs/README.md) groups setup, product configuration, operations, testing, security, and release history. Start there for the complete guide map.

## Production Operations

Production deployment is manual through **Deploy Production**, run from protected `main` with the reviewed immutable release tag or commit as its `ref`. Merging or tagging does not deploy by itself.

Follow the [deployment workflow](docs/WORKFLOWS.md#deployment-workflow), [merge smoke checklist](docs/MERGE_SMOKE_CHECKLIST.md), and [backup and restore runbook](docs/BACKUP_RESTORE.md). Local tests, configuration readiness, provider verification, and deployed behavior are separate evidence requirements.
