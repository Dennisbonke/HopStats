# M11.1.1 · Check-in Explorer and drill-down infrastructure

M11.1.1 established Explorer and drill-down navigation. M11.1.2 adds recurring
time filters and the selection summary API. CI, independent review, acceptance
and deployment are tracked separately.

## Check-in Explorer

**Explorer → Check-ins** lists imported check-ins. A row shows the beer,
brewery, observed style, occurrence time, individual rating, venue and serving
type. Expand **Check-in details** for available comments, photos, purchase
location and the canonical Untappd link. Beer links open the existing lifetime
Beer Detail. Check-in dates are displayed in Europe/Amsterdam.

**Matching beers** shows one row per beer in the same filtered check-in
population. Its counts, average rating and first and last check-ins all refer
to that population. This can include a beer first tried before the selected
range and most recently tried after it. The separate Beer Explorer continues to
use lifetime statistics.

Both views show a summary of the entire filtered population. The average uses
every rated check-in once. A zero rating contributes to the denominator and an
unrated check-in does not. The summary and current page use one SQLite read
transaction. An intervening import can change a subsequent request.

## Population and filters

All populated filters are combined with AND. Entity selectors accept one
stable ID per dimension. Use **Apply filters** to update the results, or
remove individual active filters immediately. Filter and result-view changes
reset the page. A malformed URL can be reset from its error message.

| Dimension | Query parameters | Semantics |
| --- | --- | --- |
| Name search | `search` | Case-insensitive literal substring of beer or brewery name, up to 200 characters. |
| Occurrence date | `start`, `end`, `timezone` | Either inclusive calendar boundary may be omitted. Dates use YYYY-MM-DD. Europe/Amsterdam is the default. |
| Recurring local weekday and hour | `weekday`, `hour` | Optional integers. Weekdays run from 0 (Monday) to 6 (Sunday). Hours run from 0 (midnight) to 23. Combine either or both with other predicates. |
| Exact occurrence timestamps | `start_at`, `end_before` | Optional inclusive start and exclusive end. ISO timestamps include an explicit offset. This mode is available in shared URLs. |
| Entity | `beer_id`, `brewery_id`, `style_id` | Positive decimal IDs within SQLite's signed 64-bit range. `brewery_missing` and `style_missing` select missing identities. |
| Individual rating | `rating_min`, `rating_max`, `unrated` | Numeric bounds use exact hundredths on the 0–5 scale. `unrated=true` selects null ratings. |
| Beer ABV | `abv_min`, `abv_max`, `abv_missing` | Numeric bounds use hundredths on the 0–999.99 scale. `abv_missing=true` selects null ABV. |
| Serving type | `serving_type`, `serving_missing` | Matches an imported value. Null and blank values count as missing. |
| Brewery country | `brewery_country`, `brewery_country_missing` | A missing country includes check-ins with no brewery and breweries with no imported country. |
| Venue country | `venue_country`, `venue_country_state` | `unknown` selects an imported venue with no country. `no_venue` selects check-ins without an imported venue. |
| Activity | `activity=all\|discoveries\|repeats` | Uses lifetime imported history of the authenticated account. |

Calendar bounds convert each local midnight separately. Internally the range
starts at midnight of the start day and ends just before midnight after the end
day. This handles 23- and 25-hour days and includes single-day selections.
Exact timestamps and calendar bounds are mutually exclusive. Either can be
combined with recurring filters. The server uses the same IANA timezone
conversion as Analytics, even when no date bound is supplied. The reporting
timezone also controls individual check-in timestamps and each matching beer's
first and last check-in fields. Both occurrences
of an autumn clock hour match that local hour. A skipped spring clock hour has
no events on the transition day. Each recurrence includes the start of its
hour through just before the next hour. Both parameters accept one or two ASCII
digits, with no signs, spaces or fractions. Repeated, empty and out-of-range
values return HTTP 422.

Numeric bounds are inclusive by default. Set `rating_min_exclusive`,
`rating_max_exclusive`, `abv_min_exclusive` or `abv_max_exclusive` to `true`
with the associated bound for a strict inequality. For example, rating
`[0, 1)` and `[1, 2)` share no check-ins. Include 5 by using an inclusive
maximum for the final rating bucket. Unfiltered populations include missing
metadata. Numeric bounds paired with a missing-value flag, a specific value
paired with its missing state, and reversed or empty ranges return HTTP 422.

A discovery is the account's first lifetime check-in of a beer, ordered by
occurrence timestamp and then ascending check-in ID. All later check-ins of
that beer are repeats. Classification uses lifetime ordering before other
filters, including when a historical import changes the earliest check-in.
Analytics shares this ordering. Explorer checks for an earlier record through
the existing account/beer/time/ID index, so it only classifies activity when
requested.

## API and implementation

`GET /api/v1/explore/checkins` is authenticated and uses the predicates above.
It accepts `view=checkins|beers`, `sort=newest|oldest|rating_desc|rating_asc`,
`page` and `page_size`. The defaults are check-ins, newest, 1 and 25. Page size
is limited to 100. An out-of-range page resolves to the last page, or page 1
with an empty result. Check-ins use occurrence time and ID to break rating
ties. Scoped beer rating sorts use the exact average, then latest matching
timestamp and beer ID. Missing ratings sort last in both rating directions.

The response contains `view`, `items`, `page`, `page_size`, `total`,
`total_pages` and `summary`. `total` is in the units of the selected view.
`summary` contains `total_checkins`, `distinct_beers`, `rated_checkins` and
nullable `average_rating`. Check-in rows extend the Beer Detail check-in
record with the associated beer. Matching-beer rows use the Beer Explorer
field names with scope-specific statistics.

`GET /api/v1/explore/checkins/summary` requires authentication and accepts the
same population filters as the results endpoint. It returns the four summary
fields directly, with no items, paging, sorting or entity metadata. An empty
population returns zero counts and a null average rating.

Use `GET /api/v1/explore/filter-options/{beers|breweries|styles}` for entity
lookups and `GET /api/v1/explore/checkin-options/{serving_type|brewery_country|venue_country}`
for imported text values. Both offer literal search, offset and bounded pages.
Options come from the account's imported check-ins across all dates. Applying
an option can produce an empty intersection with other filters.
Selected entities are resolved by ID when opening a filtered URL. Selection
names are shared by chips and pickers. A missing or failed name lookup leaves
the ID filter intact and removable. The full option list loads on opening
its picker.

The SQLAlchemy `checkin_population` is shared by the summary, the check-in
page and the grouped beer page. The account/time and account/beer/time/ID
indexes support the candidate range and lifetime ordering checks. Beer and
venue metadata are fetched for the current page. No schema migration, saved
selection, external lookup, or background job is required.

## Drill-down URL contract

`CheckinScope` and `DrilldownSelection` in the frontend
`checkinDrilldown.ts` module define a selection's exact predicates, source,
label, metric, range and result view. Use `drilldownLink` to serialize the
descriptor to Check-in Explorer, Beer Explorer, Brewery Explorer, or Style
Explorer. A check-in discovery or repeat metric supplies its activity
predicate. Check-in Explorer can display the matching check-ins or the
distinct beers represented by that same population.

For a period chart point, pass the point's clipped calendar start and end.
For a cumulative point, provide the full accumulation range through that
point. Existing Analytics cumulative values include the lifetime baseline,
so those selections omit the lower date boundary. `range=cumulative` labels
the origin context. The serialized boundaries are the actual query contract.

Origin metadata uses `source`, `label`, `metric`, `range`, `from` and
`original` and is kept out of the API query. `original` is a bounded encoded
query string containing only the original scope predicates, including the
activity implied by the metric. The top-level predicates always define the
current population. The original label and return URL survive changes to
the current filters. Comparison normalizes defaults, parameter ordering,
numeric spellings and exact timestamp offsets. Older links without an original
scope, or links with malformed original scope metadata, retain the return link
when its destination is valid and show that the comparison is unavailable.
Allowed return routes are Dashboard, Analytics
and existing Beer, Brewery and Style detail routes corresponding to the
source. Internal query parameters such as Analytics period and zoom survive
the return flow. Detail pages may carry one validated catalogue fallback
and an immediate detail parent without its own return parameters. Foreign URLs,
fragments and recursive return parameters are rejected. The existing Explorer helpers preserve the Check-in Explorer URL
when returning from Beer Detail and restore list scroll position when an
entry has a saved position. URL state also supports reload and browser
history.

M11.1.2 connects Analytics selections and inline summaries to this
contract. Returning from either Explorer representation restores the original
chart, selected point and Analytics controls. Scroll restoration uses the
saved position when available in the browser session.

## Dashboard and detail drill-downs (M11.1.3)

| Origin | Statistic | Explorer population |
| --- | --- | --- |
| Dashboard | Lifetime total check-ins | All imported account check-ins |
| Dashboard | Lifetime unique beers, breweries or styles | The corresponding observed entity catalogue |
| Dashboard | Rated check-ins | Lifetime imported check-ins with a rating |
| Dashboard | Six calendar months of beer discoveries | Lifetime-first check-ins for beers in the displayed period, through the displayed date |
| Beer detail | Total and rated check-ins | Check-ins for the current beer ID, with a rating filter for the rated count |
| Brewery or observed style detail | Total and rated check-ins | Check-ins scoped to that stable entity ID, with a rating filter for the rated count |
| Brewery or observed style detail | Explore all beers | Beer Explorer scoped to that stable brewery or observed style ID |

Zero-count metrics have no active drill-down. Inventory-only beers with no
imported history show the empty history state. Existing detail, Untappd, goal,
inventory and Style Completion links keep their respective destinations.

### Brewery and Style Explorer population predicates

`GET /api/v1/explore/breweries` and `GET /api/v1/explore/styles` accept
inclusive `start` and `end` calendar dates (either can be omitted), an IANA
`timezone` defaulting to Europe/Amsterdam, and `discovery=all|new|previous`.
Without a lower bound, all encountered entities qualify as new and the
previously discovered population is empty. Duplicate period keys and invalid
dates, reversed boundaries, unknown timezones, and unsupported discovery
values are rejected. The original population remains available in the URL while
edited filters define the current results. Search and advanced filters combine
with the reporting population. Sort and pagination leave the population intact.

The reporting period selects the rows. The displayed per-entity check-in
counts, beer counts, ratings, ABV and first/last tried dates still describe
the account's lifetime history. The total counts the filtered entities,
and total and page rows read from a single deferred SQLite snapshot. An import
can change the data between the overview and Explorer HTTP requests.

The return link restores Analytics reporting controls and committed chart
state, Dashboard, or the originating entity detail with its supported filters
and pagination. Same-tab parent navigation and saved scroll positions use
bounded browser state. Direct or reloaded links can use the validated URL
fallback, with bounded parent context. For example, return from a brewery's
Check-in Explorer results to its detail page, back to the filtered Brewery
Explorer, and then to Analytics.

## Link styling

Plain content links use semantic link, visited, hover and pressed colors with
an underline and a visible focus outline. Visited colors use the browser's
native CSS behavior. Components with their own styling use classed links.
A component can opt into the content rules with `content-link`.

Section navigation uses current and inactive navigation tokens, a green
current indicator and shared focus styling. Explorer, the application shell
and Style Completion navigation use state rather than browsing history for
their visual treatment. Button links and clickable table rows and cards
retain their component styling.
