# Inventory and locations API

The inventory API is scoped to the authenticated user's existing records.
Untappd supplies quantities and notes. HopStats manages storage allocations.
Location management is available to authenticated users from the
Locations page and its scoped API. M5 has private CLI provisioning and no
public registration. Use HTTPS for internet-facing deployments.

## Inventory

`GET /api/v1/inventory` returns individual stash records, never a beer-level
collapse. Supported query parameters are:

| Parameter | Meaning |
|---|---|
| `search` | Literal case-insensitive search across beer name, brewery, and original notes |
| `location_id` | Canonical location to filter |
| `include_descendants` | Include child locations for `location_id` (default `true`) |
| `unresolved` | Return records with unallocated units or unresolved location status |
| `match_status` | `external_id`, `exact`, `ambiguous`, or `unmatched` |
| `style_id` | Beer style identifier |
| `page` | One-based page number (default `1`) |
| `page_size` | Number of records, capped at `100` (default `25`) |
| `sort` | Whitelisted values such as `beer_name_asc`, `quantity_desc`, and `best_before_asc` |

Results include `items`, `page`, `page_size`, `total`, and `total_pages`.
Each item includes the imported `quantity`, an `allocations` array with location
paths and per-location quantities, `allocated_quantity`, and `unallocated_quantity`.
The legacy `location` field is derived when exactly one location has an allocation.
`location_resolution_status` uses `resolved` for fully matched entries, `partial`
for incomplete allocations, `ambiguous` for conflicting evidence, and
`unresolved` when no location could be matched. `allocation_method` is
`automatic` or `manual`.

A location filter returns one row per entry with units at that location or in
the included descendants. `location_filtered_quantity` gives the scoped number
used for display and quantity sorting. Outside a location filter it is null and
quantity sorting uses the imported total. Location sorting uses the first path
alphabetically among an entry's allocations. Every sort has the record ID as a
stable tiebreaker.

`GET /api/v1/inventory/{id}` includes the complete allocation breakdown, the
original notes, and source metadata. The detail dialog can save partial or
empty manual allocations and reset to automatic matching.

| Method | Endpoint | JSON body |
| --- | --- | --- |
| `PUT` | `/api/v1/inventory/{id}/allocations` | `revision` and an `allocations` array of `location_id` and positive integer `quantity` |
| `POST` | `/api/v1/inventory/{id}/allocations/reset` | `revision` |

Both writes require the session and CSRF header. Use the record's
`allocation_revision` as `revision`. A stale revision returns `409` and the
editor can reload the current record. The API returns `422` for invalid
allocations, including total quantities above the imported amount.

`match_status=unmatched` means that HopStats has not confirmed an identity in
the imported check-ins. It does not mean the beer was never tried.

## Locations

`GET /api/v1/locations` returns the nested canonical tree. Each node has its
full path, aliases, distinct record and beer counts, and allocated units across
itself and its descendants. The response includes the number of records with
unresolved inventory and the total unallocated units. Global inventory and
dashboard totals still use imported quantities.

`GET /api/v1/locations/{id}` returns one canonical node with its descendants.
Unknown or inaccessible IDs return `404`. Private location configuration is
described in the [import guide](imports.md).

## Location management API

All write endpoints require the authenticated session and the M5 double-submit
CSRF header. IDs are always scoped to the session's numeric user ID.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/locations` | Create a database-managed root or child |
| `PATCH` | `/api/v1/locations/{id}` | Rename, move, or edit description |
| `POST` | `/api/v1/locations/{id}/ownership` | Explicitly transfer a legacy/configured subtree to UI ownership |
| `DELETE` | `/api/v1/locations/{id}` | Delete an eligible leaf without aliases or rules and reconcile affected allocations |
| `POST` | `/api/v1/locations/{id}/aliases` | Add a UI-managed alias |
| `PATCH` | `/api/v1/locations/{id}/aliases/{alias_id}` | Edit a UI-managed alias |
| `DELETE` | `/api/v1/locations/{id}/aliases/{alias_id}` | Remove a UI-managed alias |

Mutation responses include a reconciliation summary. `409` indicates a naming,
ownership, hierarchy, or deletion conflict; `404` hides resources outside the
authenticated account; `422` indicates invalid input. Alias and rule responses
include stable IDs and `managed_by_config` provenance. Resolution rules remain
read-only in M6. Ownership transfer requires
`confirm_configuration_removed=true`; the server also rejects transfer while
the configured account's private JSON setting is active. It transfers the
selected subtree and its managed aliases/rules to database ownership without
changing IDs or inventory assignments.


## Allocation migration and rollback

Alembic revision `013_inventory_allocations` replaces
`inventory_items.location_id` with `inventory_allocations` and adds an allocation
revision token to each inventory entry. Composite foreign keys require the
entry and location on each allocation to belong to the same account. The
migration preserves inventory and location
identities, aliases, quantities, and the notes already in the database. It
backfills valid explicit matches at their imported quantity and rematches
automatic entries in bounded batches, including previously ambiguous entries.
Existing inventory benefits at startup from the upgrade without another export.

Take a consistent SQLite backup before upgrading and deploy the backend and
frontend together. The migration runs against the live database during backend
startup, takes a SQLite write lock, and rebuilds the inventory table. Allow disk
space for a second copy of that table and its indexes during the migration.

Downgrade can restore whole-entry single-location assignments. It refuses to
run while multiple-location or partial allocations or an empty manual override
would be lost. Restore a pre-upgrade backup to roll back in that case, or
explicitly resolve those entries before downgrading. Restoring a backup also
reverts subsequent changes.
