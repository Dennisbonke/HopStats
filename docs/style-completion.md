# Style Completion

M11.5.1 adds the Completion view under **Explorer → Styles**, dedicated reference
tables, and read-only APIs. Release `2026-12-11.1` bundles 1,450 current
Untappd styles. The approved HopStats baseline includes 282 eligible styles,
of which 14 are cider and 10 are mead. The remaining 1,168 definitions are
kept so check-ins can resolve to excluded styles in diagnostics. If a
deployment has no valid catalogue, Completion reports unavailable and
displays no totals. Synthetic catalogues are confined to tests.

## Initial catalogue and eligibility

The approved candidate records the [Untappd Top Rated style selector](https://untappd.com/beer/top_rated)
as the source of the current style names and IDs. The snapshot date is
2026-12-11. Its reported source SHA-256 is
`70a7e413ba573854f9e548649c367408096a2fba31181223f2a9469e8b4e3f8f`.
The release retains the numeric IDs as decimal strings and preserves the
canonical names. The source hash identifies the candidate's source snapshot.
The bundle carries a separate content checksum.

The Top Rated selector establishes which current identities were observed.
The candidate reconstructed legacy membership from a
[January 2026 comparison](https://www.reddit.com/r/Untappd/comments/1qeo9zj/the_new_legacy_styles_just_went_live/)
and later changes. The 282-style denominator is the approved HopStats baseline
for this release. Untappd has not independently confirmed the full membership
of that reconstruction. In particular, `Non-Alcoholic - Malt Soda / Fassbrause`
(Untappd ID `1007`) is an explicit inclusion decision recorded on its definition.
A later release can correct membership if stronger evidence becomes available.

Existing Style Explorer and Inventory group by observed style ID. Completion
families are explicit HopStats presentation groups, with 67 families in this
release. The review retained familiar candidate groupings such as IPA, Porter,
Cider and Mead. It consolidated the standalone Belgian and Scottish ale labels,
put Ukrainian Golden Ale with Blonde / Golden Ale, Rauchbier with Smoked Beer,
and Winter Warmer with Winter Ale. These assignments and the beverage category
filters are independent of eligibility and carry no claim of an official family
taxonomy.

### Historical retirement candidates

The candidate recorded the following 19 names as possible retirements. Their
external IDs and retirement dates were unavailable. They are retained here as
historical evidence pending verification. They do not appear in the runtime
matching catalogue or in the completion denominator. The candidate supplied
one earlier name, which is recorded without creating an alias.

| Candidate name | Historical name supplied |
| --- | --- |
| Gluten-Free | |
| IPA - Australian | |
| Non-Alcoholic - Bitter | |
| Non-Alcoholic - Blonde / Golden Ale | |
| Non-Alcoholic - Brown Ale | |
| Non-Alcoholic - Cider / Perry | |
| Non-Alcoholic - Farmhouse Ale | |
| Non-Alcoholic - Festbier / Märzen | |
| Non-Alcoholic - Fruit Beer | |
| Non-Alcoholic - IPA | |
| Non-Alcoholic - Lager | |
| Non-Alcoholic - Mead | |
| Non-Alcoholic - Pale Ale | |
| Non-Alcoholic - Porter / Stout | |
| Non-Alcoholic - Red Ale | |
| Non-Alcoholic - Shandy / Radler | |
| Non-Alcoholic - Sour | |
| Non-Alcoholic - Wheat | |
| Non-Alcoholic - Other Beer | Non-Alcoholic - Other |

## Preparing a bundled release

1. Verify the current style catalogue and review its eligibility
   classifications. Preserve evidence for the source, eligibility, identifiers,
   families and aliases in the data PR.
2. Add or replace `backend/app/data/style_catalogue.json`. Release images already
   include the backend directory. There is no runtime download or upload.
3. Validate locally with `python -m backend.app.services.style_catalogue`. Pass
   a different JSON path as the optional argument to validate before bundling.
   This command checks the file and prints its checksum without opening the
   database. Review installed identity compatibility through a development
   installation with representative previous revisions.

| Field | Contract |
| --- | --- |
| `schema_version` | Integer `1`. Unsupported versions are rejected. |
| `catalogue_version` | `YYYY-MM-DD.sequence`. The date must be a valid calendar date. Use a positive integer of up to nine digits with no leading zeroes for the sequence. Revisions sort by calendar date, then numeric sequence. |
| `source` | `name` is `Untappd`. Supply an HTTP(S) `url` without credentials or a `provenance` description that identifies the evidence, or both. `verified_at` is the actual UTC verification date in `YYYY-MM-DD` form. |
| `styles[].key` | Permanent lower-case ASCII key. Use letters and digits, with optional hyphens between segments. Never reuse a key for a different identity. |
| `styles[].external_id` | Optional verified Untappd **style** identifier as a string. Once recorded, it remains reserved for that identity. An older revision without an identifier retains that historical definition. |
| `styles[].name` and `aliases` | Canonical display name and an array of verified alternative names. Canonical and alias names share one normalized namespace across all definitions. |
| `styles[].family` | Explicit family label. Required for eligible styles. Use JSON null for an excluded definition without a verified family. Use the same spelling throughout a release. |
| `styles[].category` | Beverage category for filtering, recorded as a lower-case label in the same form as `key`, for example `beer`, `cider` or `mead`. |
| `styles[].classification` and `eligible` | `legacy`, `non_legacy` or `unknown`, and an explicit JSON boolean. All active verified legacy styles are eligible. Non-legacy and unknown classifications are ineligible. |
| `styles[].status` | `active` or `retired`. A retired style is ineligible unless the authoritative source confirms that it remains eligible. In that case supply `eligibility_evidence` describing the specific evidence and keep the classification `legacy`. |

Eligibility follows the reviewed legacy roster, which includes beer, cider,
mead and other styles. Non-legacy RTDs, wine and spirits are excluded.
Keep authoritative excluded and retired definitions where available so the
tracker can distinguish them from unmapped observations. The validator checks
structure and internal consistency. Verification of source completeness and
the meaning of each classification is part of catalogue review.

The SHA-256 checksum covers UTF-8 bytes of the parsed JSON serialized with sorted
object keys, compact separators (`,` and `:`), and literal Unicode (Python
`json.dumps(sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)`).
File indentation, object key order and equivalent JSON escapes have no effect.
Array order and string spelling are significant. Duplicate object keys are
rejected. Changes to released content require a new version.

## Identity and revision maintenance

Use the same canonical key for a verified rename or reintroduction. Keep
verified previous names as aliases. For a merge, route each verified former
name to the surviving identity. If the old canonical name must become an alias
of the survivor, omit the superseded definition from the new revision. It
remains in its original revision. For a split, map a historical name only if
the source supports one identity. A name can never credit several identities.
A retired definition can remain in the active catalogue with eligibility
disabled.

Resolver precedence is verified external ID, normalized canonical name, then
normalized verified alias. If an ID and a name resolve to different identities,
the resolver reports a conflict. The existing imports carry observed style
names but no verified style IDs. Beer IDs are never used as style IDs. Name
normalization is Unicode NFC, surrounding and repeated whitespace
normalization, and Unicode case folding. It preserves punctuation and accents.
Equivalent names on the same definition may be deduplicated.

## Installation and rollback

Migration `014_style_catalogue` creates the catalogue version, canonical
identity, definition revision and alias tables. It adds no rows to observed
catalogues, inventory or check-in history. A partial unique SQLite index permits
one active catalogue revision.

At startup HopStats validates the bundle, then takes a SQLite write transaction
before checking installed versions. A new revision and its aliases are
installed and activated in one transaction. Reinstalling an identical version
is a no-op. A version with changed content is rejected, and an older bundle
cannot replace the active revision. Missing bundles leave any installed
revision active. Invalid bundles or failed installation are logged and leave the
last valid revision intact. With no valid installed revision the API returns
`{"available":false,"reason":"catalogue_unavailable"}`.

Rollback of a failed install is automatic. To correct a successfully installed
catalogue, ship a higher version with corrected data. Downgrading the database
past migration `014_style_catalogue` removes the four reference tables and
their locally retained revisions. It preserves user data. Back up the database
if reference revision history must survive such a downgrade. Historical
definitions reflect releases installed on that database, not every prior
Untappd definition or installation on another system. Installation and
verification dates do not reconstruct which styles were eligible on the date
of a historical check-in.

## Completion and diagnostics

One eligible reference identity is complete when at least one of the signed-in
account's stored check-ins resolves to it. Unrated check-ins qualify. Existing
imports update authoritative records and are additive when later exports omit
old rows. Inventory alone has no effect. Completion combines counts and
earliest/latest check-in dates across observed styles mapped to the same
reference identity. Each beer has one observed style, so these observed
groups contain disjoint beer sets. No completion flags or observed-to-reference
mappings are stored.

The Completion view uses the authenticated, read-only
`GET /api/v1/explore/style-completion` endpoint. An available response contains
`available: true`, `catalogue` (version, checksum, source and verification date),
`summary` (overall and family counts and compact diagnostics), `styles` (all
eligible styles and their personal history), and `diagnostics` (affected
observations). Without a valid catalogue it returns the same explicit
unavailable state as the individual endpoints.

The endpoint reads the catalogue and the signed-in account's check-ins in one
SQLite read transaction and aggregates them once. A concurrent import may be
visible on the next request. It cannot change only part of the current
response. The individual `/summary`, `/styles`, and `/diagnostics` endpoints
remain available. Separately requested responses each have their own snapshot.

Search, filters and sorting run locally. Overall and family progress always
uses the complete catalogue.
Discovery sorts oldest first and last check-in sorts newest first. Missing dates
sort last, with style name and canonical key as tie breakers.

Diagnostics distinguish an unmapped name, conflicting identity evidence, a
verified excluded style, a retired style, unverified eligibility and missing
style metadata. Counts represent distinct checked-in beers and check-ins
belonging to the signed-in account. Diagnostic observations are outside the
eligible completion totals.


## Beer Explorer completion links

Beer Explorer accepts up to 150 repeated `style_id` parameters. Each must be
a positive decimal ID within SQLite's signed 64-bit range. The API counts raw
entries against the cap, including duplicates, then deduplicates before
querying. Invalid and oversized lists return HTTP 422. The UI explains the
problem and offers to clear the style IDs before loading results. The separate
100-ID brewery limit still applies.

The 150-ID limit allows existing completion links above 100. At 19 digits per
ID, the style portion of the URL takes up to about 4.35 KB before other filters.
The 150 style IDs, 100 brewery IDs, and scalar filters fit comfortably within
a 999-variable SQLite parameter budget. Selected-name lookups take at most
two 100-ID requests. Reverse proxies may impose their own total URL limits.

Completion links that exceed this limit or contain IDs beyond the browser’s
exact integer range use the shorter `reference_style` parameter with a
canonical key. Beer Explorer matches the active eligible
reference definition's canonical name and verified aliases using the same
normalization as Completion. It filters the signed-in account's beer history
without encoding or binding every observed ID. A saved key follows the active
catalogue and returns HTTP 404 if the key no longer identifies an eligible
style. When combined with an explicit style ID filter, both filters apply.

## M11.5.2 — Extended Style Completion

Implementation is in the feature branch. CI, independent review, acceptance and
deployment are tracked separately. The approved catalogue remains version
`2026-12-11.1` with 1,450 current identities, 282 eligible styles, 1,168
excluded styles and 67 presentation families.

### Dashboard and Completion views

The Dashboard shows eligible styles completed, completion percentage, missing
styles, first discoveries in the current Europe/Amsterdam calendar year and the
number of distinct missing styles represented by confirmed inventory. The widget
links to Completion and directly to its Inventory view. An unavailable
catalogue yields no completion counts.

Under Explorer → Styles → Completion, use **Progress**, **History** or
**Inventory**. The completion totals, catalogue provenance and style diagnostics
are available in all three views. Progress retains family grouping, canonical
and alias search, filters and sorting. An explicit availability filter shows
only missing styles with known inventory counts and overrides the Status
selection while active. Clearing availability restores the previous Status
selection. Overall and family totals always refer to all eligible styles.

### Missing-style export

From Progress, export all missing styles or the missing styles included by the
current filters. The selected sort applies within families for both scopes.
Empty scopes show a message and disable the download. The browser builds a UTF-8
download with the catalogue version and Amsterdam export date in its filename.

- CSV contains `canonical_style_key`, `canonical_style_name`, `family`,
  `category` and `catalogue_version`. Text fields are escaped and
  formula-like values are prefixed with an apostrophe. When inventory is
  included, `confirmed_unique_beers`, `confirmed_units` and
  `inventory_availability` are appended. Unknown availability uses blank
  counts and `unknown`. Known inventory uses numeric counts including zero,
  and either `available` or `unavailable`.
- Plain text gives the export heading, catalogue version, scope, family
  headings and canonical style names, with optional inventory annotations.

Inventory columns and annotations are included by default and can be turned off.

### Retrospective history

History answers how many styles eligible under **today’s active catalogue**
had been discovered by a given date. It uses each canonical style’s earliest
check-in, including unrated check-ins and deduplicating equivalent observed
names. Corrected imports and changes to the active catalogue can change earlier
values. Historical eligibility and the date a catalogue was installed play no
role in the timeline.

Select all time, this year, the last 12 months or an inclusive custom range.
The last 12 months end today and start the day after the corresponding date a
year ago, clamped to February 28 when needed. The custom selector accepts dates
from 1900 onward spanning at most 240 calendar months. Future dates do not
generate buckets. Monthly, quarterly and yearly buckets follow Amsterdam
calendar boundaries. Automatic uses months up to 24 calendar months, quarters
up to 96 months, and years for longer ranges. The chart allows at most 600
buckets and marks periods clipped by either edge of the range.

Choose cumulative completed styles, completion percentage, or new discoveries
per period. Discoveries before the start form the cumulative opening baseline.
A selected family supplies its own eligible denominator. Empty periods are
included inside the range. Select a chart period or use the keyboard-accessible
period selector to see the new styles, their families, local discovery dates and
links to the applicable Explorer detail or filtered beer list.

### Confirmed inventory and allocations

Inventory uses the signed-in account’s latest authoritative source, sorted by
source creation time descending and ID descending. Only positive-quantity
`external_id` and `exact` matches qualify. The linked beer must have an observed
style resolving to a currently missing eligible canonical style. Inventory-only
beers never contribute to check-in completion. No source means unknown coverage.
A source with zero qualifying items provides known zero coverage.

Each qualifying beer counts once regardless of how many inventory items or
locations refer to it. Each qualifying item contributes its quantity once.
Expanded beer details aggregate allocation rows per location and display full
paths. Unallocated units are total item units minus allocated units. Beer
profiles opened from Inventory can display a confirmed current inventory beer
without personal check-ins. Profile access in that context is revalidated
against the current account and current source.

### Diagnostics, API and URL state

Expand any diagnostic to inspect affected beers and their imported observed style
or missing metadata, brewery, check-in count and first and last check-in times.
Each beer appears once. The Beer Explorer group link applies an account-scoped
`diagnostic` filter compatible with search, sorting, pagination and other
filters, including `style_id` and `reference_style`. The filter can be removed.
A diagnostic identity is `<kind>:<observed-style-id>` or
`missing_metadata:null`. The snapshot provides that identity as a string to
preserve large SQLite IDs. Invalid input returns 422. A well-formed diagnostic
that no longer matches an account observation returns 404 from Beer Explorer.

| Endpoint | Extended contract |
| --- | --- |
| `GET /api/v1/dashboard` | `style_completion` is null when the catalogue is unavailable. Otherwise it includes completion counts and percentage, `discovered_this_year` and nullable `inventory_missing_styles`. |
| `GET /api/v1/explore/style-completion` | Adds `inventory` with source status and ID, total represented styles, unique beers and units, and a sparse map of positive counts by missing canonical style key. The diagnostic observations add `diagnostic_id`. |
| `GET /api/v1/explore/style-completion/inventory/beers` | Accepts `style_key` and `catalogue_checksum`. Returns the current source, style totals, and beer rows with units, location allocations and unallocated units. |
| `GET /api/v1/explore/style-completion/diagnostics/beers` | Accepts `diagnostic` and `catalogue_checksum`. Returns current beer and affected check-in totals, the observation name, and the page of affected beers with check-in counts and timestamps. |
| `GET /api/v1/explore/beers/{id}?inventory=true` | Allows a confirmed positive-quantity beer from the current authoritative source to open in Beer Explorer. With zero check-ins, discovery dates are null and the profile has no check-in history. |

Detail endpoints accept `page` and `page_size` (default 25, maximum 50).
Rows sort by case-insensitive beer name and then ID. Responses include
`catalogue_checksum`, `page`, `page_size` and `total`. The original summary,
style and diagnostic endpoints remain available.

The Completion URL omits `view` for Progress and uses `view=history` or
`view=inventory` for the other views. Progress uses `search`, `family`,
`category`, `status`, `sort` and `availability`. History uses the
`history_range`, `history_start`, `history_end`, `history_family`,
`history_granularity`, `history_metric` and `history_period` parameters.
`inventory_style` and `diagnostic` each hold one expanded identity, optionally
followed by `~<page>`. Detail return links and browser history restore the
originating Completion URL. An intermediate Beer Explorer list retains a return
link in browser history state.

### Read snapshots and limitations

The combined response computes completion, diagnostics and compact inventory
counts in one SQLite read transaction against one active catalogue. Each later
detail request gets its own read transaction. A changed catalogue or a scope
that is no longer applicable returns 409. The client also compares the current
detail totals, source or observation name with the combined snapshot. It offers
one snapshot reload per refresh action and discards results from cancelled
requests. Same-total changes to individual rows or allocations can appear on
subsequent detail reads. Details always show the current page rather than an
immutable copy of the original response.
