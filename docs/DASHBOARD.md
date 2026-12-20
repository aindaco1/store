# Admin Dashboard

This document describes the current Store admin dashboard at `/admin/` and `/es/admin/`.

Audience: Store maintainers and developers who need to operate, test, or extend the admin dashboard.

## Current Scope

The dashboard is now the Store back office. It manages platform settings, product catalog content, coupons, digital download files, order fulfillment, analytics, and marketing links.

Top-level tabs appear in this order:

1. Settings
2. Products
3. Coupons
4. Downloads
5. Orders
6. Licenses
7. Analytics
8. Marketing

There are no standalone Add-ons, Inventory, or Health tabs. Add-on settings live in Settings -> Platform, inventory is managed in Products, and launch/usage checks live in Settings -> Store readiness and Settings -> Plan usage.

The dashboard remembers the last selected top-level tab and Settings section in `localStorage` under `store-admin-dashboard-state:v1`. It restores tabs available to the signed-in role and gives explicit `tab=` links priority. It also saves a separate row preference for Coupons, Downloads, complimentary Licenses, Top products, Recent reminder outcomes, Orders, and Audit log. Each header offers 25 (default), 50, 100, or All. Counts exclude editor and empty-state rows. Downloads counts files in the current library listing.

## Authentication And Roles

Admins sign in by email magic link. The browser receives:

- `store_admin_session` cookie
- CSRF token used on mutating admin requests as `x-store-admin-csrf`

Roles:

- `super_admin`: full dashboard access, including Settings.
- Store-scoped limited admin with `accessScopes: ["store"]`: products, coupons, downloads, orders, inventory, attendance, analytics, and marketing. Settings and user management are denied by the Worker as well as hidden in the dashboard; the session lands on Orders.

Store users are independent of Pool campaign users. Store saves its list at
`store-admin-users:v1`; its login nonces, sessions, login history, and audit
events also use `store-admin-` keys. The Pool's unprefixed keys are never used
as a fallback, even when both Workers share a KV namespace. A person who
works in both apps needs a separate assignment in each app.

The user editor asks for Name, Email, and Role. It automatically includes
`accessScopes: ["store"]` for limited admins; no separate Access checkbox is
needed. Save users validates the whole Store list before writing. A rejected
save displays the specific validation reason and leaves the saved list unchanged.

The [2026-09-09 rollout record](release-evidence/2026-09-09-admin-access-isolation.md)
documents the deployed isolation fix, role boundaries, and simplified user editor.

Mutations are protected by admin session, CSRF, and Worker rate limiting.

When an authenticated dashboard request returns `401`, the browser clears its in-memory admin state and returns to the existing admin sign-in panel with an expired-session message. Initial unsigned visits still open the same sign-in panel without presenting the Worker response text as an error.

## Settings

Settings is available to `super_admin` users only. It reads from `/admin/settings` and publishes changes through `/admin/settings/publish`.

Current Settings sections:

- Platform: site title, platform name, company, author, timezone, support/order/update email addresses, add-ons enabled, add-on product count, and read-only app mode.
- Post-event email: compact timing/compliance, bilingual mission, destination, and balanced support URL/amount groups plus a sandboxed preview that automatically follows unsaved values, renders the delivered email styling, and switches enabled sample events between English and Spanish.
- Brand & SEO: logo, footer logo, favicon, default social image, X handle, social image alt text, same-as links, and merchant return policy controls for Product/Organization JSON-LD.
- Canonical URLs: production site URL and production Worker URL.
- Checkout: Stripe publishable key.
- Pricing: sales tax rate, default tip percent, and max tip percent.
- Tax: tax provider, origin country, regional origin behavior, New Mexico GRT API base, and ZIP.TAX API base.
- Shipping: origin, fallback fee, default shipping option, USPS settings, cache TTLs, and cooldowns.
- Marketing: default UTM/referral/share values used by the marketing link builder.
- Design: layout width, fonts, color tokens, and button radius.
- Users: admin users, roles, and access scopes. Newly added users receive a notification email with a 15-minute, one-time link that opens the dashboard directly; expired links fall back to the normal sign-in flow.
- Store readiness: launch/runtime checks, audit CSV export, and reconciliation CSV export.
- Plan usage: Cloudflare and Resend quota/usage posture.
- Advanced performance: intent prefetch, live inventory cache controls, the global Workers Cache switch, and per-route Orders, Analytics, inventory, and download-readiness switches.
- Debug: console logging flags.
- Secrets & credentials: read-only status checks for required and optional runtime secrets.
- Runtime diagnostics: current site base, Worker base, CORS allowed origin, the uncached Workers Cache gateway state, each cached admin read policy state, sampled Worker p50/p95/p99 slow-route timing, and a super-admin Workers Cache clear action.
- Admin sessions: active-session review/revocation plus 30-day minimized login history with parsed client labels and keyed network IDs.
- Audit log: filter redacted events by date, action, admin email, or search text. The shared table header shows 25 events by default and remembers your choice of 25, 50, 100, or All independently of Orders. All includes every match in the audit search window (up to 2,000 scanned events). The CSV uses the filter fields regardless of the selected row count.

Settings media fields use upload controls and image previews rather than manual path-only editing where supported.

Admin sessions and Audit log load their shared localized UI module only when either section is opened. `assets/js/admin-settings-review.js` receives a narrow set of dashboard request, formatting, status, CSV, and translation helpers; authentication, role/scope state, and API ownership remain in the core dashboard. English and Spanish use the same module and runtime message catalog.

Settings write/upload endpoints:

- `POST /admin/settings/preview`
- `POST /admin/settings/publish`
- `POST /admin/settings/logo-upload`
- `POST /admin/settings/image-upload`
- `POST /admin/settings/audio-upload`
- `POST /admin/settings/video-upload`
- `POST /admin/users`

## Products

Products is the combined catalog and inventory view. It reads from `/admin/store/products`.

List behavior:

- One row per main product, not one row per variant.
- Rows include thumbnail preview, fulfillment type, price, inventory summary, status, and edit action.
- Inventory summaries separate the editable catalog/admin baseline from authoritative coordinator values: available, committed claims, and active reservations.
- **Refresh inventory** performs one explicit authenticated read of the current coordinator snapshot. The page does not poll or create a second inventory cache in the browser.
- If the configured baseline and coordinator limit disagree, the row shows the coordinator limit as drift instead of presenting the baseline as live availability.
- Rows are draggable to change storefront display order.
- Reordering changes the browser view immediately but is not persisted until Save order is clicked. After saving, the arranged rows remain in place while deployment progresses; the list refreshes only after the exact matching run succeeds.
- Bulk status changes support active, draft, archived, and sold out.
- Product creation uses the same editor as product editing.
- **Daily product report emails** appears in both Create and Edit for every fulfillment type. Add/remove up to 20 recipients; publish an empty list to disable. Reports show yesterday’s confirmed product purchases, lifetime totals, and a full sales-history CSV at 7 AM in the store time zone and skip empty days. Recipients receive purchaser emails and product amounts; see [daily product reports](EMAIL.md#daily-product-reports).

Editor behavior:

- Product-level fields include name, price, status, fulfillment, SKU, tax category, variant mode, media, Product page content, SEO description, and preview.
- SKU is read-only. Existing product SKUs are preserved; new product SKUs derive from product name.
- Product page content uses the Store block content editor for visible product-detail copy.
- SEO description writes the front matter `description` value used by product metadata, social cards, and Product JSON-LD. Keep it concise and separate from the longer visible product page content.
- Preview renders a sandboxed static product page preview. It mirrors the public product page layout, including full-image display, product-detail spacing, responsive product copy order, compact event address formatting, and Google Maps address links. Scripts, inline event handlers, and `javascript:` URLs are stripped before the preview is injected; the frame retains an opaque origin and does not request stylesheets outside the production Content Security Policy.
- Event Address is a multiline field so street and locality lines remain distinct. **Find address** stays in the same row at desktop widths and stacks below the field on narrow screens.
- Event details and purchase controls keep their natural height in both the public product page and preview, even when the product copy beside them is longer. Event and RSVP products show the date/time and venue name in bold.
- Ticket and RSVP editors place Starts at, Ends at, and Post-event email in one three-column desktop row and stack them on narrow screens. New event products default the post-event setting to Yes. Once the configured end plus global delay has passed, the control is read-only; the Worker enforces the same cutoff. Earlier confirmed purchasers are reconciled automatically at send time, with one message per normalized email address.
- The global **Post-event delay hours** setting actively determines each enabled event's send time and lock cutoff. English and Spanish mission statements use compact bold, italic, underline, and link controls; Store does not translate authored mission copy. The email preview refreshes automatically, displays sender and subject like a mail client, renders the exact inline email design in an isolated frame, and offers only enabled non-test event products.
- Publish/Create is disabled until actual changes are present and disabled again when changes are undone.
- Publish/Create and Cancel stay in a sticky editor header so status changes and other edits always retain a visible save action. Selecting Archived, Draft, Sold out, or Active is still a pending form change until the explicitly labeled publish action succeeds.
- Publishing uses consistent status typography, aligned phase markers, and an elapsed duration that stays together. Wide editors keep progress on one row; tablet and phone widths use explicit rows without splitting action labels. The shared status layout also covers bulk publishing. Editor field layouts respond to available container width and text size, and phone gutters leave more room for controls.
- Successful production publishes return the saved commit and deployment request. One operation-aware controller handles ordinary product edits, Active, Draft, Archived, and Sold out transitions, bulk status changes, and Save order. It shows an accessible **Saved → Media → Deploying → Deployed** indicator beside the editor’s publish action, the exact GitHub run state, operation-specific copy, and elapsed save-to-deploy time. The editor or arranged rows and prior product list remain in place until that run succeeds, then the dashboard refreshes from the newly deployed Worker catalog. A failed or unobservable run leaves the saved state explicit, preserves the prior list instead of presenting it as current, and links the GitHub run when available. Publishing automatically incorporates prepared media before deploying the storefront and Worker; a failed media job leaves the current storefront unchanged and enables retry through the same action.
- Status semantics do not change with the shared controller: Active is public and inventory-aware; Draft and Archived are omitted from public listings and unavailable to checkout; Sold out remains public but unavailable to purchase.
- Archived products are excluded from public catalog JSON and listings. A direct archived page remains non-indexable with disabled purchase controls, and canonical Worker cart validation rejects the product even if a stale or manipulated browser submits it.
- Production repository reads use Cloudflare-compatible manual redirect handling and reject every 3xx response without following it. Transient GitHub transport failures are retried. If a write response is lost, the Worker reads the current file before retrying and treats an exact content match as a reconciled success; changed content remains a conflict that requires reload instead of an overwrite.
- The editor expands inline under the product row being edited.

Fulfillment-aware fields:

- Physical products show Shipping preset and inventory controls.
- Non-physical products hide Shipping preset.
- Digital products hide inventory controls.
- Service products create an order and receipt without automatic shipping, download, ticket, RSVP, calendar, or check-in fulfillment.
- Digital products show a File select when Variant Based is No.
- Digital variant-based products hide the product-level File field and show a File column per variant.
- RSVP products may enable registration and configure opening/closing timestamps, maximum party size, contact and attendee name requirements, and bounded party- or attendee-scoped questions. The guided question builder supports stable IDs, text/long-text/single-choice/multiple-choice/checkbox answers, party or per-attendee scope, required state, text limits, and 2–20 choice rows. Question IDs and choice values derive automatically from labels for new rows, are read-only like generated product and variant identifiers, and remain unchanged when an existing label is edited. Every builder field includes localized keyboard- and pointer-accessible help. The builder serializes into the existing product field; preview and publish still use the same Worker normalizer, so an invalid definition cannot be published through the dashboard.

Pricing:

- **Pricing** selects Fixed price or Pay what you want. Contributions use Service,
  no variants and no inventory tracking; invalid combinations fail before publishing.
- **Price (USD)** supplies the starting contribution. **Suggested amounts (USD)**
  accepts up to six comma-separated amounts and appears only in contribution mode.
- Preview shows the amount field and presets. The existing repository publisher
  saves `pricing_mode` and `suggested_amounts` with the product.

Variants:

- Variant Based controls whether the Variants section is visible.
- Variant label is editable.
- Variant ID and SKU are read-only and live-derived from label.
- Variant fields include File when the product is digital and variant-based.
- Variant inventory fields are hidden when inventory tracking is off.

Product write endpoints:

- `GET /admin/store/products/address-lookup`
- `POST /admin/store/products/preview`
- `POST /admin/store/products/publish`
- `POST /admin/store/products/bulk-publish`
- `POST /admin/store/products/order`
- `GET /admin/store/deployments/status`
- `GET /admin/store/products/media`
- `POST /admin/store/products/media/optimize`

### Product media browser

The product editor uses the repository-backed media browser for images, video, and audio. It supports accessible type tabs, product/default/add-on scope, filename/reference search, recent/name sorting, local previews, dimensions or duration, byte size, derivative state, placement-budget warnings, and expandable source-reference locations.

After upload, the image field, media browser, and product preview use a shared in-memory copy immediately, including replacements at the same path. The canonical repository path remains the saved value. These temporary preview bytes are discarded on reload or sign-out. Publishing is disabled while an upload is in flight.

Source and derived assets are distinct. Generated derivatives do not appear as standalone selectable media. Broken references and missing/stale derivative warnings come from `_data/media-optimization-manifest.json`; the repository remains authoritative and the dashboard does not create a KV media catalog.

Image fields use Platform's shared **Remove image** control. Removal clears only
the editor selection, retains alt text and captions, and cancels pending upload
selection results. The action is disabled when neither an image nor an upload is
selected. Publish to persist the cleared reference; repository media remains
available in the library and follows the existing reference-aware cleanup rules.

Upload and replace operations are constrained to the matching Store media directory and type. Replacements use the current GitHub content SHA so concurrent changes fail with a conflict instead of overwriting newer work. Repair dispatch reuses the existing optimizer workflow with `changed` or reviewed super-admin `all` scope. Meaningful images require alt text; explicitly decorative images may use empty alt text.

## Coupons

Coupons manages shopper-entered discount codes. It reads from `/admin/store/coupons`.

Current behavior:

- Create, edit, and delete coupon codes.
- Codes are saved uppercase and may use letters, numbers, hyphens, and underscores.
- Discounts can be a percentage off or a fixed USD amount off.
- Coupons can apply to the whole cart or to selected products.
- Draft coupons are saved but unavailable at checkout.
- Save is disabled until the editor has real changes and disabled again when changes are undone.
- Duplicate coupon codes are rejected so creating or renaming a coupon cannot overwrite another coupon.

Checkout behavior:

- Shoppers apply coupon codes in the cart.
- Discounts are applied before tax, shipping, and optional platform tip.
- Product-scoped discounts only reduce matching product line items.
- Fixed-amount discounts are capped at the eligible subtotal.
- Tips are calculated from the post-discount subtotal.
- Order records and confirmation emails include coupon code and discount amount.

Coupon endpoints:

- `GET /admin/store/coupons`
- `POST /admin/store/coupons`
- `POST /admin/store/coupons/delete`

## Downloads

Downloads is a reusable file library for digital products. It reads from `/admin/store/downloads`.

Current behavior:

- Upload a new reusable file.
- Replace an existing library file.
- See whether each file is ready and which products/variants are attached to it.
- Downloads are tied to Products through the product editor, not by creating standalone download products in the Downloads tab.

Digital delivery metadata is stored on product or variant front matter:

- Product-level `download` for non-variant digital products.
- Variant-level `download` for variant-based digital products.

Download files are stored in the configured `STORE_DOWNLOADS` R2 bucket.

Download write endpoints:

- `POST /admin/store/downloads/create`: upload a reusable library file.
- `POST /admin/store/downloads/upload`: replace a configured product/variant download object. This remains for attached catalog targets.
- `POST /admin/store/downloads/delete`: remove an R2 library file that should no longer be reused.

## Orders

Orders is the fulfillment and customer support view. It reads from `/admin/store/orders`.

Current behavior:

- Filter by order status, fulfillment type, canonical product, ticket check-in state, or search query. Product-scoped reads return only that product's item and fulfillment rows while retaining the canonical order identity.
- Orders initially shows 25 matching orders. Select 50, 100, or All to change the saved row preference. Load more appends another batch. Counts refer to orders, including when one order has several fulfillment items.
- The fulfillment and attendee CSVs include all matching records across pages. The fulfillment CSV lists order line items.
- Export attendee CSV for ticket/RSVP products. Configured registrations expand to one row per named attendee with canonical party/attendee responses; legacy orders remain one row per item.
- Import historical Snipcart CSV exports into production Store order storage.
- View order totals and fulfillment rows.
- Mark legacy ticket/RSVP rows checked in or unchecked. Named RSVP registrations expose one independently audited check-in control per attendee, and partial check-ins roll up to the existing attendance totals.
- Review the historical question labels and answers stored with a configured registration. Product edits affect new checkouts only and do not reinterpret confirmed responses.
- Keep expanded RSVP responses and attendee check-in controls inside the desktop Actions column; tablet and mobile widths continue to use the card presentation.
- Revoke or refresh digital download access from a compact row control.
- Load additional pages when pagination is available.
- Explicitly refresh Orders. When the first-page filter has not changed, the dashboard reuses its in-memory payload and announces that no new orders were found.

Performance/cache behavior:

- Non-search list/filter/page reads use the Worker `CachedAdminStoreReads` inner entrypoint after the gateway authenticates and authorizes the admin. The legacy JavaScript alias is compatibility-only and is not a configured Wrangler entrypoint.
- The browser still receives a private/no-store response with the authenticated `user`; the cacheable inner response omits user identity.
- The v2 order snapshot provides a deterministic non-PII watermark. A matching first-page request returns `unchanged: true` without order/customer rows; payloads and watermarks remain in memory and are not written to browser storage.
- Free-text search requests bypass Workers Cache because query text can contain customer data or order tokens.
- The response payload includes `page.cache.workers` metadata, and the response headers include `X-Store-Workers-Cache` and `X-Store-Workers-Cache-Entry` when the cached entrypoint is used.
- Route misses share `CachedAdminStoreOrderIndex`, so immediate Orders and Analytics variants do not repeat a cold bounded index rebuild while KV propagation catches up. Inventory reads the SKU coordinator directly and does not scan orders.

Digital order controls show the last ten access revoke/refresh events and can load aggregate failed-attempt/soft-lock diagnostics. Diagnostics never include a signed URL or raw IP address.
- Order mutations purge dependent Orders and Analytics tags through the centralized dependency map. Inventory/coordinator mutations purge the inventory policy; purge failure does not fail the mutation, and short TTLs plus the manual refresh control bound stale exposure.
- Analytics, inventory, and download-readiness cache policies are visible in Settings but default off until each passes a real Cloudflare edge benchmark.
- Settings also exposes the global cache and sanitized telemetry switches. Publishing either switch requires the normal reviewed configuration/deployment path; the dashboard never receives Analytics Engine credentials or raw telemetry rows.

Snipcart import:

- Runs only against the production Worker.
- Groups Snipcart CSV line items by invoice/token into Store order records.
- Writes deterministic `store-order-snipcart-*` order tokens so repeat imports skip existing records.
- Does not send customer emails during import.

Order support endpoints:

- `GET /admin/store/orders`
- `GET /admin/store/orders.csv`
- `GET /admin/store/attendees.csv`
- `POST /admin/store/orders/import-snipcart`
- `POST /admin/store/orders/check-in`
- `POST /admin/store/orders/download-access`
- `GET /admin/store/marketing/event-followup/products` (sample events for the Settings preview)
- `POST /admin/store/marketing/event-followup/preview` (sandboxed preview from draft settings; no audience scan or send)

## Analytics

Top campaign channels groups settled orders by their saved UTM medium. Each row shows its order count and scoped revenue. Untagged means the order has no recorded medium.

Analytics reads order data from `/admin/store/analytics`, refreshes on tab load, and can be scoped to one canonical product. Product-filtered revenue uses the matching persisted line-item subtotals instead of attributing the entire mixed-product order to the selected product. Tip revenue sums persisted tips from settled orders only. When one product is selected, a mixed order's tip is allocated in proportion to that product's share of the persisted order subtotal.

Current dashboard cards and tables cover:

- Orders
- Fulfillment rows
- Revenue
- Tip revenue
- Average order value
- Physical, digital, ticket, and RSVP quantities
- Check-in totals and check-in rate
- Fulfillment breakdown
- Product breakdown
- Status/payment breakdowns
- Referral and UTM breakdowns

The Top products CSV includes the full ranked product breakdown for the selected filter, regardless of the displayed row count.

There is no separate Settings -> Analytics section. Provider usage and runtime telemetry live under Settings -> Plan usage and Settings -> Runtime diagnostics.

Analytics changes should stay operational and explainable. Do not add behavioral tracking, customer profiling, ranking, or inferred traits without an ethical risk review, a data-minimization reason, access controls, retention notes, and tests or release evidence for private/no-store handling where applicable.

## Marketing

Marketing contains the referral/UTM link builder and abandoned checkout controls.

Link builder:

- Destination path/URL
- Referrer name
- Generated referral code
- UTM source, medium, campaign, and content
- Generated URL
- QR preview
- PNG/SVG QR downloads
- Copy URL
- Save referral
- Edit/delete saved referrals

Abandoned checkout:

- Reads reminder queue health.
- Shows pending/sent/failed/suppressed state. Recent reminder outcomes includes up to 20 retained events.
- Allows suppressing and unsuppressing reminder emails.

Marketing and reminder changes must preserve consent, suppression, clear purpose, and bounded frequency. Avoid urgency copy or engagement loops that pressure customers beyond the transactional or opted-in reason for contact.

Marketing endpoints:

- `GET /admin/store/marketing/referrals`
- `POST /admin/store/marketing/referrals`
- `DELETE /admin/store/marketing/referrals`
- `GET /admin/store/marketing/draft`
- `POST /admin/store/marketing/draft`
- `DELETE /admin/store/marketing/draft`
- `GET /admin/store/marketing/abandoned-checkout/health`
- `POST /admin/store/marketing/abandoned-checkout/suppression`
- `DELETE /admin/store/marketing/abandoned-checkout/suppression`

The shared draft endpoints remain available for the link-builder draft state, but they are not a separate top-level workflow.

## Write Paths

Production admin publishes write through GitHub and trigger a site rebuild where needed.

Local development admin publishes can write directly to the local checkout through the local repo sidecar started by `./scripts/dev.sh`.

Local repo write mode:

- Enabled when `APP_MODE=test` and `ADMIN_LOCAL_REPO_WRITES_ENABLED` is truthy.
- Worker calls `ADMIN_LOCAL_REPO_SERVICE`, defaulting to `http://127.0.0.1:8799`.
- Startup regenerates the Worker catalog before serving requests. The sidecar watches `_products/*.md` and `_config.yml`, including file renames and deletions, and runs the existing catalog generator when those sources change. Generated output is atomic and unchanged output is not rewritten.
- Existing Podman dev images need a one-time `PODMAN_REBUILD=1 ./scripts/dev.sh --podman` to include Ruby for the sidecar's catalog generator.
- Local product saves explicitly request catalog regeneration. The dashboard retains the editor until the authenticated deployment-status endpoint confirms the running Worker has the saved catalog hash, then reloads the product list. Local progress is labeled as local; it never triggers GitHub or claims a production deployment.
- If regeneration fails, the file is still saved, the previous valid catalog stays intact, and the dashboard preserves the editor with a saved-but-not-refreshed warning. Correct the YAML, run `npm run catalog:generate` for diagnostics if needed, then reload the dashboard. Do not recreate or overwrite an apparently missing product from stale editor data.
- The sidecar only listens on `127.0.0.1`.
- The sidecar requires bearer auth using `ADMIN_LOCAL_REPO_TOKEN` or `ADMIN_SECRET`.
- Supported sidecar operations are `/read`, `/list`, `/write`, `/write-base64`, `/rebuild`, and `/health`. `/rebuild` requires the same bearer auth as file operations and runs only the fixed repository catalog generator; it accepts no command or path from the browser.

Primary write targets:

- `_config.yml`: Settings publish.
- `_products/*.md`: product create/edit/order and digital download associations.
- `assets/images/products/`: product image uploads.
- `assets/images/defaults/`, `assets/audio/defaults/`, and `assets/videos/defaults/`: settings/default media uploads.
- `STORE_DOWNLOADS` R2 bucket: digital download files.
- `STORE_STATE` KV: admin audit events, coupons, inventory overrides, marketing referrals, abandoned checkout state, order/download/check-in state.

## Accessibility And Responsiveness

Hover over an info button or focus it with the keyboard to read field help. Tap or click to keep it open. Press Escape, tap again, or click outside to dismiss it.

The dashboard uses native tab roles, keyboard tab navigation, mobile tab selects, status regions, and labeled responsive table rows.

Responsive behavior currently covered by E2E tests:

- Admin tab layout on tablet.
- Products table/editor on mobile.
- Product preview event address formatting, Google Maps links, and product-detail spacing.
- Multiline event address preservation, desktop inline lookup placement, and narrow-screen stacking.
- Coupons table/editor on mobile.
- Orders rows on mobile and single-action check-in buttons in desktop tables.
- Downloads rows on mobile.
- Spanish admin route tab compactness.

## Main Files

- Admin page: `_layouts/admin.html`
- Admin behavior: `assets/js/admin-dashboard.js`
- Lazy session/audit behavior: `assets/js/admin-settings-review.js`
- Admin styles: `assets/partials/_admin.scss`
- Worker admin API: `worker/src/index.js`
- Admin auth helpers: `worker/src/admin-auth.js`
- Local repo sidecar: `worker/src/local-repo-service.mjs`
- E2E coverage: `tests/e2e/admin-dashboard.spec.ts`
- Auth/security coverage: `tests/security/auth-protection.test.ts`

## Verification

Run the focused admin dashboard suite:

```bash
npx playwright test tests/e2e/admin-dashboard.spec.ts --project=chromium --workers=1
```

Run the security checks that cover admin protection:

```bash
npm run test:security
```

Run a local build after dashboard markup or style changes:

```bash
bundle exec jekyll build --config _config.yml,_config.local.yml
```

### Software licensing pilot

The **Licenses** tab owns software-license administration. Its cards, fields,
checkboxes and localized info bugs reuse the dashboard components. When licensing
is disabled, it shows an unavailable message with no controls. Configured test-mode
licensing reuses fulfillment permissions for
complimentary issuance/list/recovery; paid-order reconciliation, refunds and
renewal cancellation require super-admin access. No published paid offer or
production enablement is implied. See [the operator guide](SOFTWARE_LICENSING.md#customer-and-operator-management-ui)
for confirmations, refund retry identity and remaining launch acceptance.

Use **Refresh complimentary licenses** to open the list. Its header shows the number loaded while more pages are available. **Load more** appends another batch, and **All** follows the remaining pages to the end.

### Shared block editor ownership

The dashboard uses the pinned Platform Admin Shell’s `block-editor-browser` composer
for the block model, toolbar, ordering, type changes, alignment, slash insertion
and event routing. The pinned module and classic script share one implementation.
The dashboard retains its field/media controls, URL and clipboard policy, data
projection, preview, save and publish workflow. Upgrading this dependency requires
the editor characterization tests and browser dashboard suite; rollback reverts
the adapter and Platform gitlink together.
