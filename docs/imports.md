# CSV imports

M2 supports two native Untappd CSV exports. The importer selects a format from
the header set, not from the filename. Unknown columns are accepted and retained
in bounded private source metadata; missing required columns, malformed rows,
duplicate identifiers, invalid numbers, and invalid dates reject the complete
file.

## Supported formats

- **Check-ins:** the native export containing `checkin_id`, `bid`,
  `brewery_id`, `beer_name`, `brewery_name`, and `created_at`.
- **Stash:** the native export containing `item_id`, `beer_name`,
  `brewery_name`, and `quantity`.

The parser uses UTF-8 CSV rules, including quoted multiline comments. Check-in
timestamps are stored in UTC and retain the original offset in minutes. See
[timestamp interpretation](#timestamp-interpretation) for how offsets are chosen. Ratings are
decimal values and missing ratings remain NULL. Stash date sentinels such as
`0000-00-00` become NULL while `2100-01-01` remains a date and is marked
suspicious.

## Uploading

Use the **Imports** page, select the relevant export, and upload it. A stash
upload requires an explicit confirmation because it is an authoritative full
snapshot: current source items are upserted, unchanged items are retained, and
items absent from the valid new snapshot are removed. Check-in imports are
additive; records omitted from a later check-in export are not removed.

The HTTP endpoints are:

```text
POST /api/v1/imports/checkins   multipart fields: file, optional source_exported_at and source_timezone
POST /api/v1/imports/inventory  multipart fields: file, confirm_replacement=true
GET  /api/v1/imports
GET  /api/v1/imports/{id}
```

Successful responses contain counts such as:

```json
{
  "id": 12,
  "source_type": "inventory",
  "filename": "untappd-stash.csv",
  "status": "completed",
  "inserted_count": 4,
  "updated_count": 1,
  "unchanged_count": 167,
  "removed_count": 0,
  "rejected_count": 0,
  "error_code": null,
  "errors": []
}
```

Failed runs remain in import history and include a concise `error_code`,
`error_summary`, and row/field errors where available. Validation failures do
not modify catalog, check-in, or inventory data. Uploaded files are processed
in memory and are not retained by default. The default maximum upload size is
10 MiB and can be changed with `HOPSTATS_MAX_UPLOAD_BYTES`.

For stash imports with a trusted export timestamp, clients may also send
`source_exported_at` as ISO-8601. A snapshot older than the latest dated
snapshot is rejected with `older_snapshot` unless the client explicitly sends
`allow_older=true`. Native stash exports do not contain a reliable export-level
timestamp, so this safeguard is opt-in for callers that have one.

For an existing inventory, an undated snapshot is rejected with
`undated_snapshot` unless the client explicitly sends `allow_undated=true`.
An identical reimport (same SHA-256) is safe without the override. The Imports
page performs this as a two-step flow: ordinary replacement confirmation first,
then a separate warning acknowledgement only when the server identifies an
undated or older replacement.

## Optional check-in export generation time

Enter the time Untappd generated the export when you know it. The Imports
page indicates the browser timezone and offers UTC for times supplied in UTC or
for disambiguating a clock change. Leave the field blank for an undated export.

The check-in endpoint accepts `source_exported_at` as an ISO-8601 datetime with
`Z` or an explicit offset, or a wall-clock datetime with `source_timezone`
set to an IANA timezone. The API rejects impossible dates, nonexistent or
ambiguous wall-clock times, values later than the start of import, and exports
containing a check-in later than the supplied generation time. The latter two
errors are audited as `invalid_export_time` with no changes to check-in data.

The API returns `source_exported_at` in the import result and history. Successful
check-in uploads save UTC export metadata and imported records in one
transaction using the existing nullable `import_runs.source_exported_at` column
from revision `001_foundation`. Legacy timestamps stay null. Failed
runs carry no check-in export timestamp. No migration or backfill is needed.

The latest recorded check-in is the newest event in the imported account data.
Export generation time describes the source file. The import time describes
when HopStats handled the file. [Analytics coverage](analytics.md#check-in-export-coverage)
uses these times independently.

## Matching and reimports

Check-ins use `(user, source_system, checkin_id)` and beers use Untappd `bid`
when available. Stash rows use `(user, untappd_stash source, item_id)`. A stash
beer has a provisional `untappd_stash` identity that is reused on repeated
imports by exact normalized beer and brewery names plus release-relevant
metadata such as bottled/best-before dates and catalog numbers. It is never replaced by a
check-in beer merely because an exact match exists; instead, the inventory row
stores a separate match status and matched check-in beer reference.

Matching is conservative: exact external ID first, then a unique exact match
after Unicode normalization, whitespace collapsing, and casefolding. Punctuation,
vintage years, and barrel descriptors are not stripped. Multiple candidates are
`ambiguous`; no candidate is `unmatched`. New check-ins automatically reconcile
existing unresolved stash rows.

Catalog policy is source-aware and explicit: a later non-empty source value may
replace a conflicting non-empty value, but empty values never erase useful
metadata. Purchase location remains separate from storage notes, and M2 does
not infer canonical storage locations.

## Storage locations

Storage locations are resolved separately from beer matching. `purchase_location`
remains the place where a beer was acquired; it is never used as storage. Notes
are preserved unchanged.

Set `HOPSTATS_LOCATION_CONFIG` to a private JSON file based on
[`config/locations.example.json`](../config/locations.example.json), and identify
its owner explicitly with `HOPSTATS_LOCATION_CONFIG_USER_ID` (the immutable
numeric `users.id`). The configuration is safe to apply repeatedly. Location
hierarchy entries are additive. Aliases and resolution rules declared in the
file are authoritative only for definitions previously marked
`managed_by_config=true`: obsolete managed aliases/rules are removed on the
next startup, while database-managed definitions are never deleted or claimed.
Canonical locations are never deleted merely because they are absent from the
file. Rows created before location-configuration provenance was introduced are
treated as unknown for safety and are not removed automatically.

The authenticated **Locations** page is now the normal administration surface
for database-managed locations. It creates database-owned roots and children,
supports stable-ID rename/move/description edits, and manages UI aliases. Every
mutation reconciles automatic inventory assignments synchronously; explicit
assignments and original notes are preserved. Deleting a location leaves its
manual units unallocated. Configuration-managed locations,
aliases, and rules are shown with their provenance and remain read-only.

The `locations.managed_by_config` migration field is `true` for locations
created from JSON, `false` for new UI locations, and `NULL` for legacy rows
whose provenance cannot be reconstructed. Legacy unknown rows are preserved
and locked against structural edits rather than guessed or recreated. The
Locations page provides an explicit owner-controlled **Classify as UI-managed**
or **Transfer to UI management** action. It transfers the selected subtree,
aliases, and rules without changing IDs, and requires confirmation that the
owning account's private JSON configuration has been removed. The API rejects
transfers while that configuration is active, preventing a later restart from
recreating the old hierarchy. Back up the SQLite database before changing
ownership or configuration.

For a failed deployment, stop the application, preserve the failed database,
and restore the last known-good SQLite file from the Docker volume backup
before restarting. See [allocation migration and rollback](inventory.md#allocation-migration-and-rollback)
for the inventory schema upgrade.

For initial single-account provisioning, `HOPSTATS_LOCATION_CONFIG_USERNAME`
may be used instead. If neither owner setting is supplied, a configuration is
applied only when exactly one account exists, preserving compatibility with
single-user installations. Startup refuses to apply an unowned configuration
when there are zero or multiple accounts; it never guesses an owner or copies
private locations to other accounts. Do not set both owner settings. In Docker,
the JSON file must also be mounted inside the container at the configured path.
Do not commit real aliases, notes, exports, or personal storage mappings.

After changing aliases or rules, reconcile existing records without re-uploading
the stash:

```bash
HOPSTATS_LOCATION_CONFIG=/run/secrets/hopstats-locations.json \
HOPSTATS_LOCATION_CONFIG_USER_ID=1 \
  python -m backend.app.reconcile_locations
```

Automatic entries are recalculated. A single resolved location line receives
the entire imported quantity. When multiple note lines provide location
evidence, each unambiguously matched line receives one unit, repeated locations
are combined, and remaining units stay unallocated. More lines than units
leave the entry ambiguous. A whole-note alias or rule can still match free-form
notes when it agrees with the only recognized line and the other lines have no
location evidence. When structured lines fit the imported quantity, partial
allocations retain their unresolved units. Matching uses the existing
canonical names, aliases, and configured rule priorities.

An identical reimport or a change limited to line endings, whitespace within or
around lines, or blank lines preserves a manual allocation, including an empty
one. A quantity change or meaningful change to the original notes restores
automatic matching. The original notes are stored as supplied in the CSV.

## Adding an importer

Implement the `Importer` protocol in `backend/app/importers/base.py`:

1. Detect a unique header signature without relying only on a filename.
2. Parse a binary stream into a `ParsedImport` containing normalized records
   from `backend/app/schemas/imports.py`.
3. Validate the complete stream before persistence and return row/field errors
   through `ImportValidationError`.
4. Register the adapter in `backend/app/importers/registry.py`.

Persistence services consume normalized records and should not depend on the
source layout. JSON check-ins and generic inventory CSV are future adapters and
are intentionally not implemented until representative samples and semantics
are available.

## Timestamp interpretation

Some Untappd check-in exports omit timezone data. An offset embedded in
`created_at` determines the instant and original offset. When `created_at` is
naive and the export supplies `created_at_iso`, that field must include an
explicit offset and determines the instant. These exports can pair a timestamp
ending in `+02:00` with a separate value of `2` in hours. Without an explicit
timestamp offset, HopStats accepts `timezone_offset` in integer minutes or signed `HH:MM`,
with magnitude below 24 hours and a minute component from 00 to 59. An invalid
column value produces a row and field error. With neither offset available,
HopStats uses `HOPSTATS_IMPORT_DEFAULT_TIMEZONE` (UTC by default). Repeated and
skipped local times in the fallback timezone require an explicit offset.

### Repairing confirmed timestamp discrepancies

1. Make a consistent SQLite backup. Compare the affected account's Untappd
   check-ins with a trusted offset-aware export by exact external ID
   (`checkins.external_id` and CSV `checkin_id`). Compare both
   `occurred_at_utc` and `original_offset_minutes` with the instant and offset
   encoded in `created_at`. Record mismatches separately from IDs with no
   source match. A stale export can also differ after an Untappd edit, so
   confirm the intended timestamp before selecting a row for repair.
   The import audit's SHA-256 can identify the exact file uploaded in a run
   when that file is still available.
2. Keep the complete trusted source rows for confirmed IDs, including the
   original `checkin_id` and explicit timestamp offset in `created_at` or
   `created_at_iso`. Test the filtered CSV
   on the backup first. The upsert matches on account, source system and
   external ID, preserves the internal ID, and updates other supplied check-in
   fields too. Compare those fields with the backup before using the CSV in
   production. A repair of existing rows should report zero inserts and the
   expected number of updates. A second identical upload should report zero
   updates and mark all supplied rows unchanged.
3. Check Explorer's UTC timestamps and original IDs. Check that the calendar
   dates, weekdays, hours and first/last timestamps are correct in the reporting
   timezone. Compare analytics buckets, discovery order, and any affected
   date-based milestone progress. These metrics read the check-in timestamps
   when queried. Import-run snapshots are recorded for the new run.

A uniform timestamp shift is unsafe. In particular, minute-sized stored
offsets can be a clue when an export pairs whole-hour values with offset-aware
timestamps. Verify the source instant and each stored row individually.

## Limitations

Imports require an authenticated HopStats session and CSRF header. Provision an
account with the interactive CLI described in [authentication.md](authentication.md).
Keep personal exports out of issue trackers and the repository. There is no
fuzzy matching, manual matching UI, background worker, or JSON support.

Import serialization uses process-local locks. The supported deployment is one
Uvicorn process with one worker, as used by the Dockerfile and Compose setup;
running multiple workers requires a future cross-process lock or database
coordination change before it is safe for concurrent authoritative snapshots.

The dashboard records the four lifetime check-in totals immediately before
and after each successful check-in import in the same transaction as its data
changes. Its import deltas are the net effect of the latest successful import;
failed imports and older imports from before this feature do not create a
comparison. Existing records are not backfilled. Direct database edits or
other future write paths after an import can make the live totals differ from
the recorded post-import totals; those later changes are not attributed to an
import and appear in the delta only if included in a subsequent successful
check-in import transaction.
