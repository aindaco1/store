# Ethical Risk Review

This guide adapts the Ethical OS Toolkit from the Institute for the Future and Omidyar Network for Store feature work. Use it as a product and engineering review prompt, not as a replacement for security, accessibility, legal, tax, or privacy review.

Run this review before shipping changes that affect customer data, admin access, checkout/payment, pricing, coupons, referrals, reminders, analytics, media uploads, public product content, localization/accessibility, automation, AI/ML, public tokens, signed links, exports, backup/restore, or any new external provider integration.

Source: [Ethical OS Toolkit](https://ethicalos.org/) by Institute for the Future and Omidyar Network, 2018, CC BY-NC-SA 4.0.

## Store Principles

- Anticipate misuse, not only intended use. Consider first-order effects, then plausible second- and third-order effects after the feature scales or is copied into another workflow.
- Map who is affected. Include buyers, admins, limited admins, event attendees, email recipients, people represented in product media, Spanish-language users, disabled users, low-connectivity users, and people whose data appears in exports or backups.
- Minimize customer and admin data. Collect only what Store needs for checkout, fulfillment, tax, support, fraud prevention, and operations. Do not add hidden tracking or user-data monetization.
- Keep behavior understandable. Users should not be surprised by what Store collects, sends, stores, publishes, exports, or makes available to admins.
- Preserve real consent and off-ramps. Reminder, referral, marketing, lookup, and notification flows must stay opt-in where appropriate, suppressible, scoped, and clear about why the user is being contacted.
- Design against abuse. Assume malicious actors may try fraud, harassment, doxing, scalping, deceptive product content, stolen links, token replay, admin compromise, or bulk export misuse.
- Keep access fair and testable. New flows should preserve keyboard access, high-zoom usability, localized copy paths, and transparent rules for pricing, coupons, inventory, eligibility, and admin permissions.
- Prefer auditable systems. Sensitive mutations, automated decisions, data exports, and recovery actions need logs, owner visibility, tests, and a rollback or escalation path.

## Risk Lenses

| Ethical OS lens | Store review questions |
| --- | --- |
| Truth, disinformation, propaganda | Could product copy, email copy, SEO metadata, availability, pricing, policy text, media, or analytics mislead customers or operators? Could an upload or admin publish path enable impersonation or deceptive content? |
| Addiction and attention capture | Does the feature push unnecessary urgency, repeated reminders, intrusive notifications, or engagement loops? Is there a clear reason to interrupt the customer, and can they stop it? |
| Economic and access inequality | Who is excluded by language, disability, geography, payment method, shipping policy, tax behavior, pricing, coupons, or inventory rules? Are fees, discounts, and eligibility rules transparent? |
| Machine ethics and bias | Does the change add automation, recommendations, risk scoring, prioritization, fraud handling, or AI/ML? If so, can affected people understand the decision and get human review when needed? |
| Surveillance and chilling effects | Does Store collect behavior, location, attendance, order, referral, or admin activity data that could expose a person or group? Who can view, export, subpoena, or misuse it? |
| Data control and monetization | Is every collected field necessary? Can access be limited, revoked, exported, restored, or deleted according to the runbooks? What happens if the data leaks, the project changes ownership, or the feature is retired? |
| Implicit trust and user understanding | Would a reasonable customer or admin be surprised by the feature? Are terms, consent, status text, errors, and admin labels clear enough to understand without reading code? |
| Hateful or criminal actors | Could someone use the feature to harass, stalk, defraud, steal, launder, spread hate, bypass event access, or weaponize signed links/downloads/admin exports? What blocks, limits, and audits exist? |

## Review Workflow

1. Identify the touched Store surfaces: public storefront, cart, checkout, order lookup, order success, admin, Worker route, cron job, email, export, provider integration, backup, or docs.
2. Mark which risk lenses apply. If none apply, record `Ethical risk review: N/A - <reason>` in the PR.
3. For each applicable lens, record one concrete risk and one mitigation. Prefer existing controls such as Worker canonicalization, signed token scope, private/no-store responses, CSRF, roles/scopes, rate limits, i18n catalogs, accessibility evidence, suppression records, audit events, and release smoke.
4. Add or update tests where the mitigation can be tested. For untestable mitigations, record the manual review owner/date in the PR or release evidence.
5. Block release when a high-impact risk has no mitigation, owner, rollback path, or customer/operator communication plan.

## Red Flags

Pause and get explicit owner review before merging when a change:

- collects a new class of customer, attendee, admin, location, device, behavioral, or payment-adjacent data
- changes who can access customer data, order details, downloads, tickets, admin exports, or audit records
- adds background sends, reminders, referrals, marketing loops, or notification frequency changes
- adds automation that affects eligibility, price, discount, fraud handling, fulfillment, ranking, or admin visibility
- exposes new public URLs, signed links, public metadata, sitemap entries, or crawlable shells for private workflows
- changes backup, restore, import, export, or reconciliation behavior for sensitive records
- introduces user-generated uploads, generated content, third-party scripts, AI/ML, or analytics beyond operational diagnostics
- makes customer-facing policy, refund, tax, shipping, availability, or event-access claims

## Documentation Expectations

- Update the owning doc when a mitigation becomes part of the workflow. Do not leave ethical-risk decisions only in a PR comment.
- Keep customer-facing copy truthful, localized through the existing catalog when applicable, and specific about consent, suppression, fulfillment, and support paths.
- Keep runbooks honest about residual risk. If a mitigation depends on operator review, state the owner, evidence, and cadence.

## v1.0.6 Cache And Recovery Review

- **Surveillance/data control:** Workers Cache telemetry could become hidden admin monitoring. Mitigation: the Analytics Engine schema is fixed to route, cache status/bypass, duration, response size, and expected operation counts; it excludes identity, order, URL/query, cookie, token, location, and response-body fields and has an independent kill switch.
- **Implicit trust/admin access:** A reusable scheduled admin session would broaden access to customer rows. Mitigation: the nightly probe uses a dedicated rate-limited credential whose endpoint returns metrics only and cannot purge, change settings, or invoke checkout/fulfillment operations.
- **Backup misuse:** Captured order/admin/R2 data could expose customers or copyrighted files. Mitigation: sensitive capture requires exact acknowledgement, public-key encryption plus decryptability verification, protected approval, private temporary files, complete provider enumeration, preview-only restore, aggregate-only evidence, read-after-write verification, and exact-snapshot cleanup with zero-residual checks. No unattended production restore path exists.
- **Automation and economic harm:** A restore during active checkout or webhook settlement could duplicate or lose payment/inventory effects. Mitigation: the quarterly job uses Worker-wide request/error preflight, production concurrency, fresh one-time admin access, a restricted live read-only Stripe comparison, preview resources, idempotency fixture coverage, and no Stripe/email/check-in write path. Durable Object inventory correction additionally requires distinct super-admin maker/checker approval and maintenance/webhook/reservation interlocks. Production restore retains separate maintenance and second-review gates.
- **Accessibility, localization, and SEO:** The work adds operator scripts, settings rows, and private endpoints only. Existing boolean Settings controls remain keyboard/zoom covered; no public copy, locale route, metadata, sitemap, or crawl behavior changes.
- **Residual owner evidence:** Store operations must approve RPO/RTO/retention and the long-term off-account destination, supply a fresh one-time token and restricted live Stripe read key for each protected drill, verify decryption on a second isolated device/location, and record the first fully protected scheduled drill before the recurring recovery objective is described as proven. A live KV/R2 preview restore/readback/cleanup has passed, but admin-export, second-device, live Stripe, S3, and recurring-cadence evidence remain open.

## v1.0.7 Operations Hardening Review

- **Admin surveillance:** Session review could become employee tracking. Mitigation: retain only admin identity/role/source, timestamps, parsed browser/OS/device, and a 16-character keyed network fingerprint for 30 days; never retain full IP, full user agent, or precise location. Access is super-admin-only, revocation requires CSRF, and revocations are audited. Residual owner: Store operator, reviewed 2026-07-10.
- **Access denial and false positives:** Download abuse controls could lock a legitimate customer using an expired link. Mitigation: lock only after 10 failures for the same order plus keyed network fingerprint within 15 minutes, limit the lock to 30 minutes, clear the failure window after a valid request, keep the entitlement unchanged, and expose support/admin refresh controls. Residual owner: Store support/operator, reviewed 2026-07-10.
- **Audit/export misuse:** Searchable audit records could expose operational or customer data. Mitigation: return an explicit redacted field set, retain existing role/CSRF boundaries, exclude arbitrary event details, and keep CSV private/no-store. Residual owner: Store operator, reviewed 2026-07-10.
- **Automation and configuration drift:** A scheduled checker could silently alter production or leak secrets into issues. Mitigation: Production Posture reads config, binding names, secret names, and sanitized provider evidence only; it writes no runtime/provider state and creates an issue containing statuses rather than values. Residual owner: Store operator, reviewed 2026-07-10.
- **Language inequity and misleading approval:** Automated localization evidence could be mistaken for professional translation. Mitigation: packets state that professional/native-speaker review is not claimed, preserve creator-authored product copy, and require reviewer/locale/date/residual issue fields before expanding locales. Residual owner: Store content owner, reviewed 2026-07-10.
- **Performance and low-connectivity access:** Remote fonts, oversized media, or over-eager images can delay usable content. Mitigation: enforce Podman Lighthouse/resource budgets, split admin CSS, self-host licensed Inter, defer Adobe CSS, generate responsive media, and prioritize only the actual LCP candidate. Adobe project `font-display` remains an operator-controlled external setting if further LCP improvement is required.
- **Recovery data control:** A separately located, operator-controlled recovery device is acceptable only as an encrypted, checksum-verified, append-only copy with local decrypt verification; it must not be exposed as a public file server. Restricted live Stripe comparison and the first fully protected recurring drill remain credential/operator gates.

## v1.0.7 Post-Release Lockdown Review

- **Supply-chain compromise:** Mutable Action tags could execute changed third-party code with repository or production credentials. Mitigation: pin every external Action to a reviewed full commit SHA, declare workflow/job permissions explicitly, keep pull-request tests read-only with synthetic credentials, and use Dependabot for reviewable SHA updates.
- **Operational credential residue:** A one-time recovery login token could remain stored after it expires even though it no longer provides useful recovery evidence. Mitigation: create it immediately before approval, delete it after use or expiry, and never treat secret-name presence as freshness proof.
- **Authentication capability disclosure:** An unauthenticated provider CLI could start a device-login flow during an automated probe and leave a short-lived pairing capability in operator logs. Mitigation: preflight Stripe CLI state with captured `stripe whoami`, skip endpoint reads when signed out, discard identity/auth output, and use only fixed redacted failure categories across release, setup, and backup tooling.
- **User impact:** The lockdown changes CI permissions, dependency maintenance, test reproducibility, and documentation only. They do not change checkout, pricing, fulfillment, admin authorization, data collection, localization, accessibility, SEO, or customer-facing behavior.

## v1.0.8 Media, Payment, Email, and Recovery Review

- **Pricing truth and economic harm:** Divergent add-on price rules could misstate a checkout or rewrite historical reporting. Mitigation: one mirrored browser/catalog/Worker/admin contract makes blank inherit, preserves explicit zero, rejects invalid/negative/over-ceiling values, applies current catalog truth only to new selections, and preserves confirmed order prices. Residual owner: Store operator, reviewed 2026-07-13.
- **Media truth, consent, and accessibility:** Repository uploads could publish misleading, unlicensed, broken, oversized, or inaccessible product media. Mitigation: repository sources remain authoritative; deterministic references/hashes/warnings make replacement reviewable; meaningful images require alt text; decorative state is explicit; optimization never silently replaces a source with a larger derivative. Content rights and the final localized media-admin copy remain Store content-owner release gates.
- **Payment duplication:** Crash recovery or reconciliation could create a second charge. Mitigation: Stripe writes are deterministically idempotent only where retry-safe, signed webhooks use leases/completion markers, reconciliation is bounded and read-only, and ambiguous money states expose no manual create/confirm/retry/refund/cancel action. Residual owner: Store payment operator, reviewed 2026-07-13.
- **Unwanted or repeated messaging:** A durable queue could resend stale email or ignore consent. Mitigation: payloads and idempotency are frozen, processing uses leases/backoff, ambiguity stops for review, abandoned-cart reminders require consent/unsubscribe, and permanent bounce/complaint suppression is shared. Post-event commercial email is limited to one deduplicated confirmed purchaser per event, requires repository opt-in before the scheduled cutoff, records activation time, automatically reconciles earlier confirmed purchasers only when due, fails closed for legacy activation state, carries a durable optional-email opt-out, and never suppresses essential receipts, tickets, security, or order updates. The Settings preview renders copy without scanning or exposing customer data, and no general-purpose historical backfill control is available. Short-lived one-time links remain immediate. Residual owner: Store messaging operator, reviewed 2026-08-26.
- **Data control and surveillance:** Processor or delivery evidence could become a long-lived customer/provider payload archive. Mitigation: no raw Stripe/Resend payload is retained; identifiers/status/times are minimized; suppression is hashed; outbox payload PII expires after 30 days; webhook markers expire after 35 days; minimized processor/delivery/reconciliation evidence expires after 400 days and is classified in the recovery inventory.
- **Admin power and destructive automation:** Media replacement, full optimization, reconciliation, or recovery could be abused. Mitigation: role/scope, CSRF/origin, current-SHA, directory/type, super-admin, protected-environment, reviewer, read-only provider, and preview-only recovery boundaries remain in force. No unattended production restore or money mutation is added.
- **Recovery concentration risk:** Backups in the production account or on one operator machine can fail with the system they protect. Mitigation: the `v1.0.8` closure plan requires a separate-account private encrypted immutable archive, second-location decryption, restricted live Stripe read-only comparison, preview restore/readback, and zero-residual cleanup. Residual owner: Store recovery operator; evidence remains open as of 2026-07-13 and blocks claiming the recurring protected objective is proven.
- **Language and access inequity:** The new media dashboard adds English strings before runtime-message extraction. Mitigation: `v1.0.8` release closure requires reuse of the existing English/Spanish catalog, placeholder checks, focused dashboard assertions, and deployed sampling; fabricated translated product copy is explicitly prohibited.

## v1.0.9 Policy, Crawl, and Admin Review

- **Final-sale pressure and consumer harm:** A no-returns default can be misleading or used to deny remedies for Store error, damaged/defective/incorrect/missing goods, delayed/canceled fulfillment, duplicate charges, fraud, or rights supplied by law. Mitigation: stable localized policy links and the pre-payment checkout notice disclose final-sale status; Terms preserve those separate remedies, make the seven-day damage-report request a verification guideline rather than a waiver, and require delay consent or cancellation/refund when physical merchandise cannot ship on time. Residual owner: Store operator/legal reviewer, reviewed 2026-07-14.
- **Policy/metadata drift:** Customer copy, checkout disclosure, JSON-LD, and Worker settings could describe different return programs. Mitigation: one configured return category drives conditional Terms and structured data; synchronization clears finite-window fields when returns are not permitted; generated SEO tests reject a fictitious return window.
- **Crawl visibility and accidental disclosure:** Text/XML drift or a permissive selector could submit private/admin/order URLs, while generated build dates could misrepresent freshness. Mitigation: one selector feeds both formats, explicit content dates are the only `lastmod` source, and generated plus deployed audits reject private URLs, duplicates, invalid/future dates, parity drift, malformed responses, and blocking interstitials.
- **Admin power, privacy, and low-connectivity access:** Session revocation and audit exports expose sensitive operational controls, and a growing core bundle delays all admin tasks. Mitigation: canonical authorization/CSRF/redaction rules stay server-owned; the localized review UI is lazy and receives only a narrow dashboard API; executable per-bundle and aggregate budgets prevent the extraction from becoming an unbounded second dashboard.

## v1.2.0 RSVP Registration Review

- **Attendee privacy and surveillance:** Custom questions can collect accessibility, dietary, age-group, or other sensitive information about people who did not operate checkout. Mitigation: registration is opt-in per RSVP product, question count/length and party size are bounded, authored definitions stay repository-backed, answers stay out of browser storage, public catalog data, Stripe metadata, logs, audit records, and email content, and the operator guidance says to ask only what event operations require. Authoritative orders and the derived admin model remain restricted/private-no-store and follow encrypted backup retention. Residual owner: Store event operator, reviewed 2026-08-18.
- **Unauthorized disclosure and export misuse:** Named attendee search, response review, and CSV export can expose a guest list. Mitigation: existing Store admin session, `store:read`, CSRF/origin mutation, private/no-store, and encrypted-export handling remain in force; response values are escaped in browser/email rendering and are never interpolated as HTML. Operators must remove working CSV copies when no longer needed. Residual owner: Store event operator, reviewed 2026-08-18.
- **Eligibility and access errors:** Stale pages or tampered answers could admit excess guests, submit after a deadline, or invent a choice. Mitigation: the browser is advisory; the Worker resolves the current canonical product, validates open/close timestamps, exact attendee count, party limit, required fields, allowed options, and inventory before confirming the order. Historical orders retain their canonical question snapshot when product definitions later change.
- **Compatibility and unequal access:** A complex RSVP form could break checkout for merch, downloads, paid tickets, legacy RSVPs, keyboard users, Spanish-language users, or low-connectivity visitors. Mitigation: `event_details.registration` is an explicit RSVP-only gate; other products use the unchanged path; the UI uses labels, fieldsets, legends, focusable error targets, localized system copy, no new network dependency, and in-memory drafts. Regression, localization, accessibility, generated-site, and performance gates remain release requirements.
- **Payment confusion and unnecessary provider exposure:** Showing payment controls on a free registration could imply a charge or load a payment provider that is not needed. Mitigation: zero-total checkout omits tip and payment-method controls, uses a direct **Complete order** action, and does not prewarm Stripe; paid and mixed totals retain the existing PaymentIntent path, and a Worker-returned PaymentIntent overrides a stale browser estimate.
- **Admin power and attendance manipulation:** Per-attendee check-in changes event attendance records. Mitigation: mutations retain the existing `fulfillment:manage`, Store scope, session, CSRF, order-ready, and audit boundaries; unknown attendee IDs fail closed; partial state rolls up deterministically; and legacy item-level records remain reversible. No public check-in mutation or payment/provider action is added.
- **Future-feature overclaiming:** Waitlists, self-service changes, private invitations, event broadcasts, offline scanning, walk-ins, series, and RSVP analytics introduce new identity, capacity, communication, device, and inference risks. Mitigation: these remain explicitly unshipped roadmap items with server-authoritative capacity, purpose-limited messaging, narrow roles, privacy, recovery, localization, accessibility, and ethical-review gates required before implementation or public claims.

## Admin Invitation Review

- **Misleading access control (2026-09-09):** The Store checkbox offered an invalid choice because every limited Store admin requires Store access. The user editor now assigns the existing Store scope automatically and shows Name, Email, and Role. Worker validation and super-admin restrictions remain authoritative. Browser coverage verifies new users, role changes, and self-account protection; the [rollout record](release-evidence/2026-09-09-admin-access-isolation.md) records live verification.

- **Cross-application access and user-list corruption (2026-09-09):** Store and Pool shared a KV namespace and unprefixed auth keys. Store now uses separate keys for users, legacy per-user records, login nonces, sessions, minimized login history, and audit events. No unscoped fallback or automatic role conversion is permitted. The migration requires explicit Store membership and preserves Pool campaign assignments; existing Store sessions require fresh sign-in. Limited admins retain Store operations while settings and user management are denied at the API. Local shared-namespace tests cover isolation, token rejection, role boundaries, and readable validation failures. Deployment and live membership verification remain separate evidence.

- **Forwarded or intercepted admin invitations:** A direct access email is a bearer credential until it is redeemed or expires. Mitigation: new-admin notices reuse the existing signed login exchange, expire after 15 minutes, are deleted on first successful exchange, and re-check the current KV-backed admin-user list before issuing a session. Removing the user invalidates an unredeemed invitation, expired links fall back to the normal sign-in flow, and no password or reusable secret is introduced. Residual owner: Store operator, reviewed 2026-08-27.

## Product Media Publishing Review — 2026-09-06

- **Publication truth and automation:** An uploaded source could become public before its display assets are ready, or an optimizer could overwrite concurrent work. Media preparation now precedes both storefront and Worker deployment, preserves uploaded source bytes, verifies source/derivative hashes, and stops on broken references or encoding failure. Automatic incorporation is confined to product/media/manifest changes with a normal fast-forward push; repository protection is not bypassed. Existing public content stays live when preparation fails.
- **Privacy and access:** Temporary preview bytes remain in browser memory and are cleared on reload/sign-out. Canonical form payloads retain repository paths, and the opaque preview iframe keeps its existing script/attribute sanitization. There is no new media database, customer-data collection, or provider mutation. Existing admin scope, CSRF, and current-file-SHA upload checks remain authoritative.
- **Status and accessibility:** The existing publishing controller exposes media/build progress in a compact sticky action area with localized English/Spanish copy and failure retry. Progress is indeterminate until jobs provide evidence; successful local tests do not imply a successful hosted production run. Content rights and authored alt text remain the operator’s responsibility.

## Jev Message Evaluation Review — 2026-09-22

The opt-in [Jev message pilot](TESTING.md#opt-in-jev-message-pilot) sends only
selected repository copy and synthetic rendered messages to Cloudflare/TypeSafe.
It uses existing email capture and a blocked network during rendering, accepts
no arbitrary input files, and introduces no runtime AI or customer-data storage.
Fixed request limits, no automatic retries, and explicit incomplete/review states
bound provider use and prevent a failed evaluator from implying approval.
Its English/Spanish controls are engineering judgments: operator review remains
necessary before adopting a gate or changing customer copy. No payment, email
send, deployment, or translation approval follows automatically from a score.

## Pay what you want — 2026-10-07

- **Money and understanding:** Presets are suggestions, the custom field remains
  available, standard tax is disclosed before checkout, coupons cannot reduce the
  chosen contribution, and the optional tip defaults to zero. Integer-cent bounds,
  canonical product eligibility, explicit Pay and existing payment hashes/retries
  prevent hidden multiplication or a new charge during recovery.
- **Claims and visibility:** The Paradiso product describes a one-time contribution
  without admission or sponsorship benefits. It makes no tax-deductibility promise.
  Structured data publishes a minimum price specification rather than presenting
  the starting suggestion as a mandatory price.
- **Data and messaging:** Existing private order storage, retention and transactional
  receipts are reused. No donor list, public total, new customer field, background
  campaign send, or new storage family is introduced.
- **Access and administration:** Presets and custom entry use labeled keyboard
  controls and existing English/Spanish system copy. Admin preview/publish uses
  the same role, origin, CSRF and repository boundaries. The user selected presets,
  standalone fulfillment, coupon exclusion, zero default tip and standard tax in
  this task; local verification and production release remain separate.

## Ticket QR Order Email — 2026-10-24

The signed QR verification page displays the purchaser's order email to anyone holding a valid ticket link, as selected by the Store operator for order identification at check-in. Forwarding the link therefore shares the email as well as ticket details. The change reuses the authoritative order field, adds no storage or logging, preserves signature/expiry validation and private/no-store/noindex responses, and keeps attendance mutations behind existing admin authorization. Missing emails are omitted, displayed values are escaped, and English/Spanish labels and narrow-screen wrapping are covered by tests.

## Checkout ZIP Edits — 2026-10-27

Address edits can hide corrections, submit incomplete values, or retain a tax quote for the previous destination. Billing fields now stay editable once revealed, U.S. quotes/preparation wait for a complete ZIP, and the Worker resolves the tax state from an exact postal reference, with existing ZIP ranges as fallback, before provider selection. Tax totals refresh before the explicit Pay action; replacing payment still requires successful cancellation of the prior intent. Browser regressions cover interrupted typing, preserved focus/values and updated totals, while address tests reject known ZIP/state conflicts and keep city aliases as optional corrections. No new customer data, storage, provider or tax-rate policy is introduced; existing regional/offline rate coverage remains an operator responsibility.

## Open US local-rate estimates — 2026-10-27

The owner selected subscription-free public data and continued checkout with a
labeled offline estimate when local coverage cannot be resolved. The bundled
Platform ZIP lookup adds local rates without disclosing customer addresses
to a new service. Ambiguous, missing, or expired coverage keeps the existing
regional fallback and explicitly says local taxes may be missing, including at
zero. ZIP-based local quotes also disclose that they are estimates. This policy
can undercollect; it does not claim complete nationwide compliance or determine
nexus, product exemptions, shipping taxability, or event sourcing. Data refreshes
require checksum/schema validation and review before release. Server-generated
rate provenance is retained with the order; existing retention and private
order boundaries apply. See [Tax data](TAX.md) for coverage and refresh details.

### Postal consistency review

The open postal reference can be incomplete or stale. Store blocks only a supplied state that conflicts with a known ZIP assignment; unknown entries and city aliases remain usable. City changes require an explicit choice, and validation never clears fields or moves focus. Feedback sends no street, name, or email and uses private/no-store responses with no new persistence. Lookup outages do not label addresses invalid; server validation still protects canonical checkout. Snapshot refreshes require review. This check is distinct from delivery validation and tax jurisdiction accuracy.

## Daily product reports review (2026-10-28)

The product owner explicitly requested per-product reports to configurable email
recipients and approved the 7 AM, previous-day, empty-day-skip and minimal-row
rules. The implementation adds no recipients to existing products. Only existing
authorized Store product editors can change the list through the existing
CSRF-protected publishing path. The editor explains that recipients see purchaser
emails and product amounts. Delivery is one message per recipient and excludes
names, addresses, attendee answers, order tokens and access links. Published
recipient removal is checked again before outbox delivery. Stable identities and
existing provider retry limits prevent blind duplicate sends; reports do not
change orders, inventory or money. Source-repository visibility and the existing
outbox retention/quarantine policy remain explicit in the email and recovery
docs. Store operations owns recipient accuracy and any forwarded/exported mail;
removal cannot revoke a message already delivered. Validation uses synthetic
orders and captured email payloads, with no real recipient sends.


### Lifetime product history (2026-10-29)

The requested historical record extends the same recipient access to all retained
confirmed purchases of that product through the report day, including imported
purchases. The email states the cutoff and excludes names, addresses, attendee
answers and bearer order tokens. Each recipient receives a separate CSV; removed
recipients and provider suppressions are rechecked before delivery. Spreadsheet
formula prefixes are neutralized, and full history is attached rather than
silently omitted when the inline table reaches 50 rows. Summary currencies are
kept separate, and original discounted line amounts remain authoritative. This
is a purchase history, not net settlement or refund accounting. Storage reuses
the quarantined outbox and existing limits/retention. Store operations owns
recipient accuracy and retention of forwarded/downloaded attachments; removal
cannot revoke delivered history. Tests and previews use synthetic records only.

## Private admin configuration review

The privacy risks are exposing operator identities and granting recovery
access to the wrong account. Production releases require a Worker secret
and reject public admin entries. The active directory remains authoritative.
Verify the authorized recovery mailbox privately and compare directory roles
and assignments across the release. Keep evidence to pass/fail outcomes.
Login and session checks follow saved membership, even for a recovery
address. No change to payment or email delivery.
The deploying operator owns the remaining risk of a stale recovery list.
