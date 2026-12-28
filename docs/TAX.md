# Tax rate data

Store's `nm_grt` provider keeps its existing New Mexico address lookup and
starter/fallback policy. For other US destinations it tries the bundled
Platform ZIP snapshot before the existing offline rules. `offline_rules`
uses the same US lookup. `flat`, paid `zip_tax`, and international rules retain
their existing behavior. No subscription, API key, new database, or runtime
request is needed for the bundled US data.

## Coverage and estimates

[Platform Tax Core 0.6.0](../shared/dust-wave-platform/packages/tax-core/refresh/README.md)
checks 19 state sources. Only ZIPs with a current, unambiguous general
rate qualify. The [Platform source table](../shared/dust-wave-platform/packages/tax-core/refresh/README.md#sources-and-meaning)
lists each source. Alaska uses the remote seller commission's paired sheets.
Virginia requires agreement with its general locality schedule. Streamlined
Sales Tax states require a full ZIP record and agreement across every
applicable address and ZIP+4 record. Competing state claims block the ZIP.
The Apache-2.0 OpenSalesTax crosswalk, license and notice stay in Platform.

For subtotal-only quotes, the local lookup stops above $500 in Alaska
and $300 in Tennessee to avoid applying rates beyond local limits.
A local match does not authorize collection. Under the existing US origin
settings the sales-tax library returns `charge.direct = false` for Alaska.
A matched Alaska quote keeps the source and a zero charge.
The Worker records
`state_agency_zip_snapshot`, the version digest and original source timestamp.

Local quotes are estimates. ZIP data cannot establish street-level jurisdiction.
A quote needs an active edition less than 90 days old. Incomplete matches,
unsupported destinations and gaps between releases use the existing regional
estimate. The legacy source cannot gain a new date from another state's update.

The Worker skips ZIPs with conflicting address or ZIP+4 records,
cross-state matches, multiple applicable cities/counties, missing or overlapping
active rates, and unsupported county/city combinations. A supplied ZIP+4 does
not bypass those checks. Alabama, Colorado, and Louisiana are excluded because
the upstream documents local coverage gaps. New Mexico uses its existing
provider. Rates older than 90 days **since the source asset update** expire;
re-downloading an unchanged file does not renew freshness.

As selected by the store owner, missing/ambiguous/stale local coverage keeps the
existing offline regional rate and lets checkout continue. The customer sees
**Estimated tax (...%; local taxes may be missing)**, including on zero-rate
fallbacks. This can undercollect local tax. It is a deliberate availability
policy, not an assertion that the offline rate is the complete amount due.

The Worker uses the same resolver for previews and canonical checkout. New
orders retain the server-generated estimate flag, coverage, source version,
components, and timestamp in `orderDraft.taxDetails`; settled totals are never
recalculated. No new storage key family or customer data is introduced. The
snapshot is Worker-only and is not downloaded by storefront browsers.

Existing taxable-subtotal, shipping, origin, and destination-selection policy
is unchanged. This change does not determine registration/nexus, product-specific
exemptions, holidays, or event sourcing. In particular, an admission's applicable
location can be its venue rather than the buyer's billing ZIP; a general NYC
rate alone does not establish that an NM event owes NYC tax. See
[NY tax sourcing guidance](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/sales_tax_rates_additional_sales_taxes_and_fees.htm).

## Refresh and review

Platform checks agency files Mondays at 09:17 UTC and on manual
dispatch. The read-only job uploads validated changes for review. For a
local candidate, follow the [Python setup and data review guide](../shared/dust-wave-platform/packages/tax-core/refresh/README.md),
then run `npm run tax:update -- --output=/absolute/candidate.json`.
The command leaves the bundled data and submodule pin untouched.

Review dates, coverage and rate changes before releasing Platform. Advance
each app's exact pin and version expectations, run the tax tests and
`npm run test:premerge`, then follow its Worker release process.
Revert the pin and expectations together for rollback. Expired data still
uses the labeled regional fallback.

```sh
npx vitest run tests/unit/open-us-tax.test.ts tests/unit/tax.test.ts
```

The tests cover NYC's full stack, representative local rates, ZIP edits,
ambiguous boundaries, date transitions, overlapping rates, source expiry,
invalid schemas, and preservation of the last snapshot on failed imports.

## ZIP, state, and mailing city consistency

For US billing and shipping addresses, Store checks a supplied state against
an exact ZIP entry before preparing payment or quoting tax. Five-digit ZIPs and
ZIP+4 use the same reference. Full state names and abbreviations are accepted.
The same Worker helper serves the form's private `POST /address/check` feedback
and canonical shipping, tax, and checkout validation. Exact entries also take
precedence over broad ZIP ranges when inferring the tax state.

A conflict asks the shopper to correct either ZIP or state; it never silently
changes their address. A different city produces an optional suggestion with a
**Use [city]** button. Alternate mailing names remain allowed. Unknown ZIPs,
military entries without state data, and non-US addresses receive no new
consistency restriction. This is not street/deliverability validation, issuer
AVS, or proof of a street's tax jurisdiction.

The Worker-only reference is derived from [GeoNames US postal data](https://download.geonames.org/export/zip/),
licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Store groups
ZIP entries by state and mailing city and removes entries without a state.
GeoNames supplies this data as-is without guarantees of accuracy, timeliness,
or completeness. Attribution, source URL, retrieval date, and archive SHA-256
are retained in `shared/dust-wave-platform/packages/tax-core/data/us-postal.json`. Run `npm run postal:update -- --output=/absolute/postal-candidate.json`
(Python 3, standard library only) to create a reviewable refresh in Platform.
The updater requires an explicit output and never changes a consumer pin. Review changed
ZIP assignments and city names, then run the address/tax regressions and normal
premerge gate before releasing it. No subscription or runtime third-party
address request is needed.

The browser sends only country, ZIP, state, and city to Store, after input has
settled. Results are private/no-store and not persisted; the existing tax rate
limit protects the endpoint. Stale responses are ignored. A feedback request
failure is not treated as an invalid address; canonical checkout still enforces
known conflicts. No new customer storage key family is introduced.
