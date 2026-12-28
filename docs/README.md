# Store Documentation

Start with the guide for the work you are doing. The [root README](../README.md) introduces Store and identifies the current release; [AGENTS.md](../AGENTS.md) defines repository-wide operating rules.

## Where to start when something breaks

- **An estimate appears to be missing local tax** — [read the quote’s coverage](TAX.md#reading-a-tax-estimate) and check which data the Worker uses.

- **Wrong price or sold-out badge** — compare the two [catalog outputs](PROJECT_OVERVIEW.md#current-catalog) and the [inventory projection](WORKFLOWS.md#inventory-workflow).
- **Buyer left during checkout** — follow the [hold states and recovery rules](CHECKOUT_HOLDS.md#authority-and-payment-boundaries).
- **A charge appears without fulfillment** — start with [order troubleshooting](WORKFLOWS.md#troubleshooting-an-order). Keep order links and buyer information private.
- **A save succeeded but the shop looks old** — trace [admin publishing](WORKFLOWS.md#admin-publishing-workflow) and [verify the release](WORKFLOWS.md#verify-a-release).
- **A new contributor needs a first test** — use the [system map](PROJECT_OVERVIEW.md#system-map) and [focused checks](TESTING.md#choose-a-test-by-change).

## Getting Started And Architecture

| Guide | Use it for |
| --- | --- |
| [Contributing](CONTRIBUTING.md) | Host/Podman setup, local service URLs, configuration synchronization, and pull request preparation |
| [Project overview](PROJECT_OVERVIEW.md) | Architecture, shared dependency pins, source layout, catalog model, and ownership boundaries |
| [Podman](PODMAN.md) | Container prerequisites, engine selection, runtime troubleshooting, and local parity |
| [Worker README](../worker/README.md) | Worker-only startup, bindings, routes, secrets, and API implementation context |

## Product And Store Configuration

| Guide | Use it for |
| --- | --- |
| [Customization](CUSTOMIZATION.md) | Fork configuration, identity, URLs, checkout settings, media, and localized overrides |
| [Products and add-ons](ADD_ON_PRODUCTS.md) | Product metadata, variants, prices, inventory, coupons, and optional add-ons |
| [Admin dashboard](DASHBOARD.md) | Private product/media editing, orders, inventory, coupons, analytics, marketing, users, and publishing |
| [RSVP registration](RSVP.md) | Registration windows, named attendees, custom questions, private responses, and check-in |
| [Localization](I18N.md) | Shared translated copy, locale routing, product overrides, and adding a language |
| [SEO](SEO.md) | [Public sharing and artwork](SEO.md#sharing-a-product), metadata, crawl behavior, product requirements, and private route visibility |

## Payments, Fulfillment, And Operations

| Guide | Use it for |
| --- | --- |
| [Payment processor](PAYMENT_PROCESSOR.md) | Canonical checkout, Stripe setup, webhooks, order data, and reconciliation |
| [Tax data](TAX.md) | Open US local-rate coverage, estimate fallback, source licensing, and periodic refresh |
| [Shipping](SHIPPING.md) | Shipping presets, USPS quotes, tax interaction, and fulfillment |
| [Downloads](DOWNLOADS.md) | R2 files, signed access, entitlement behavior, and fallback mappings |
| [Email](EMAIL.md) | Senders, message types, local dry runs, durable delivery, suppression, and localization |
| [Software licensing pilot](SOFTWARE_LICENSING.md) | Test-only complimentary and paid licenses, checkout, renewals, operator actions and launch gates |
| [Licensing server secrets](SOFTWARE_SERVER_SECRETS.md) | Key recovery, rotation and the local authenticated admin preview |
| [Workflows](WORKFLOWS.md) | Cross-system lifecycles, storage map, publishing, deployment, scheduled operations, and rollback |
| [Backup and restore](BACKUP_RESTORE.md) | Data inventory, snapshots, recovery, retention, rehearsal, and production restore gates |
| [Performance](PERFORMANCE.md) | Executable budgets, caching, runtime evidence, and incident procedures |

## Testing, Security, And Review

| Guide | Use it for |
| --- | --- |
| [Testing](TESTING.md) | Test commands, coverage, pre-merge execution, release smoke procedures, and provider evidence |
| [Merge smoke checklist](MERGE_SMOKE_CHECKLIST.md) | Test data, pass/fail criteria, acceptance checks, skips, and release sign-off |
| [Accessibility](ACCESSIBILITY.md) | Keyboard, screen reader, text scaling, motion, and responsive layout checks |
| [Security](SECURITY.md) | Trust boundaries, authorization, secrets, private data, and release preconditions |
| [Security test README](../tests/security/README.md) | Focused Worker security suite setup and coverage |
| [Ethical risk review](ETHICAL_RISK.md) | Money, data, messaging, automation, admin power, media, and accessibility review |
| [Pull request template](PULL_REQUEST_TEMPLATE.md) | Change summary and verification record |

## Capabilities And Release History

- [Roadmap](ROADMAP.md): current capability inventory and future work.
- [Checkout hold implementation](CHECKOUT_HOLDS.md) — ticket reservation policy, payment boundaries, and recovery.
- [Checkout UX review, September 2026](checkout-ux-review-2026-09-24.md): HoldMyTicket comparison, Store pre-payment observations, and proposed checkout/hold improvements; planning evidence, not shipped behavior.
- [v1.5.0 upgrade checklist](release-evidence/v1.5.0.md) covers checks and rollback for this release.
- [Changelog](../CHANGELOG.md): version-by-version changes.
- [Release evidence](release-evidence/): dated validation, provider, rollout, and rollback records, including historical design QA.
- [2026-09-09 admin access rollout](release-evidence/2026-09-09-admin-access-isolation.md): Store/Pool identity isolation, role enforcement, and removal of the redundant Store checkbox.

- [Platform reuse batch 2](platform-reuse-batch2-2026-09-14.md) and [licensing gate evidence](release-evidence/2026-11-04-license-management.md) document the original integration and pilot checks.

## Documentation Maintenance

Keep procedures in the guide that owns the topic and link to them from other guides. Contributor setup owns local startup; Testing owns test execution; the merge smoke checklist owns acceptance and sign-off. Keep durable behavior in topic guides and dated observations in release evidence. Historical evidence records what was checked at the time, not current verification.

Keep README, LICENSE, AGENTS, and CHANGELOG at the repository root. Root `admin.md`, `orders.md`, `order-success.md`, and `terms.md` are Jekyll page sources. Worker and test READMEs stay beside their code, and shared submodules retain their own documentation.

When moving a guide, update incoming links and check relative paths and section anchors from its new location. Keep this index current as guides are added or consolidated.

## Writing public release notes

Describe what changed, who will notice it and what a fork needs to verify.
Use synthetic examples. Summarize checks and their limits in the release
record. Keep raw logs, screenshots of real accounts, customer records and
deployment-specific settings in private operator records. Review the
rendered Markdown and attachments before publishing.
