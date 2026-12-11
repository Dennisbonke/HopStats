import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import UTC, datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import event, func, inspect, select, text, update
from sqlalchemy.exc import IntegrityError

from backend.app import db
from backend.app.main import initialize_database
from backend.app.models import (
    Beer,
    BeerStyle,
    Checkin,
    InventoryAllocation,
    InventoryItem,
    InventorySource,
    Location,
    ReferenceStyle,
    ReferenceStyleRevision,
    StyleCatalogueVersion,
    User,
)
from backend.app.schemas.explore import MAX_BEER_STYLE_IDS
from backend.app.services import style_catalogue
from backend.app.services.import_service import ImportService
from backend.app.services.reference_styles import ReferenceStyleResolver, StyleResolution
from backend.app.services.style_catalogue import install_catalogue, read_catalogue
from backend.app.services.style_completion import dashboard_completion
from backend.tests.test_checkin_import_service import checkin_csv, row
from backend.tests.test_explore_api import _beer, _checkin, _user_id

PREFIX = "/api/v1/explore/style-completion"


def definition(key, name, family="Ales", category="beer", **kwargs):
    return {
        "key": key,
        "name": name,
        "family": family,
        "category": category,
        "classification": "legacy",
        "eligible": True,
        "status": "active",
        "aliases": [],
        **kwargs,
    }


@pytest.fixture
def catalogue(tmp_path):
    payload = {
        "schema_version": 1,
        "catalogue_version": "2026-01-15.2",
        "source": {
            "name": "Untappd",
            "url": "https://example.test/synthetic-style-fixture",
            "verified_at": "2026-01-15",
        },
        "styles": [
            definition(
                "ale",
                "Café Ale",
                external_id="fixture-ale",
                aliases=["Historic  Ale", "historic ale"],
            ),
            definition("stout", "Stout"),
            definition("cider", "Dry Cider", "Cider", "cider"),
            definition("mead", "Dry Mead", "Mead", "mead"),
            definition(
                "wine", "Table Wine", None, "wine", classification="non_legacy", eligible=False
            ),
            definition("retired", "Retired Brew", eligible=False, status="retired"),
            definition("unknown", "Unverified Brew", classification="unknown", eligible=False),
        ],
    }
    return tmp_path / "synthetic-catalogue.json", payload


def write(path, payload):
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def install(path, payload):
    with db.SessionLocal() as session:
        return install_catalogue(session, write(path, payload))


def response(client, endpoint):
    result = client.get(PREFIX + (f"/{endpoint}" if endpoint else ""))
    assert result.status_code == 200, result.text
    return result.json()


def test_no_catalogue_and_authentication(client, catalogue, monkeypatch, caplog):
    assert not response(client, "summary")["available"]
    path, _ = catalogue
    path.write_text('{"schema_version":2}')
    monkeypatch.setattr(style_catalogue, "BUNDLED_CATALOGUE", path)
    initialize_database()
    assert "Unsupported catalogue schema version: 2" in caplog.text
    for endpoint in ("", "summary", "styles", "diagnostics"):
        assert response(client, endpoint) == {
            "available": False,
            "reason": "catalogue_unavailable",
        }
    client.cookies.clear()
    for endpoint in ("", "summary", "styles", "diagnostics"):
        assert client.get(PREFIX + (f"/{endpoint}" if endpoint else "")).status_code == 401


def test_catalogue_installation_history_and_numeric_version_order(
    client, catalogue, monkeypatch, caplog
):
    path, payload = catalogue
    monkeypatch.setattr(style_catalogue, "BUNDLED_CATALOGUE", path)
    write(path, payload)
    initialize_database()
    first_checksum = read_catalogue(path)[1]
    path.write_text(json.dumps(payload, sort_keys=True, indent=2, ensure_ascii=False))
    with db.SessionLocal() as session:
        assert install_catalogue(session, path) == "unchanged"
        initial_id = session.scalar(select(ReferenceStyle.id).where(ReferenceStyle.key == "ale"))
    assert response(client, "summary")["catalogue"]["checksum"] == first_checksum
    assert response(client, "summary")["completed"] == 0

    newer = deepcopy(payload)
    newer["catalogue_version"] = "2026-01-15.10"
    newer["styles"][0].update(name="Renamed Ale", aliases=["Café Ale", "Historic Ale"])
    newer["styles"][1]["external_id"] = "fixture-stout"
    assert install(path, newer) == "installed"
    assert install(path, payload) == "unchanged"
    assert response(client, "summary")["catalogue"]["version"] == newer["catalogue_version"]

    older = dict(payload, catalogue_version="2026-01-15.9")
    assert install(path, older) == "older"
    with db.SessionLocal() as session:
        history = session.execute(
            select(ReferenceStyleRevision.name, ReferenceStyleRevision.style_id)
            .where(ReferenceStyleRevision.style_id == initial_id)
            .order_by(ReferenceStyleRevision.id)
        ).all()
        assert history == [("Café Ale", initial_id), ("Renamed Ale", initial_id)]
        historical_stout_ids = session.scalars(
            select(ReferenceStyleRevision.external_id)
            .join(ReferenceStyle)
            .where(ReferenceStyle.key == "stout")
            .order_by(ReferenceStyleRevision.id)
        ).all()
        assert historical_stout_ids == [None, "fixture-stout"]
        with pytest.raises(IntegrityError):
            session.execute(update(StyleCatalogueVersion).values(active=True))
        session.rollback()
        path.unlink()
        style_catalogue.install_bundled_catalogue(session)
        path.write_text("invalid json")
        style_catalogue.install_bundled_catalogue(session)
        assert "Bundled style catalogue rejected" in caplog.text
    assert response(client, "summary")["catalogue"]["version"] == newer["catalogue_version"]

    with pytest.raises(ValueError, match="Conflicting content"):
        install(path, dict(newer, styles=payload["styles"]))
    reassigned = deepcopy(newer)
    reassigned["catalogue_version"] = "2026-01-15.11"
    reassigned["styles"][0]["key"] = "reassigned"
    with pytest.raises(ValueError, match="External ID conflicts"):
        install(path, reassigned)


@pytest.mark.parametrize(
    ("change", "error"),
    [
        ({"schema_version": 2}, "Unsupported catalogue schema"),
        ({"schema_version": True}, "Unsupported catalogue schema"),
        ({"catalogue_version": "2026-01-15.02"}, "YYYY-MM-DD"),
        ({"source": {"name": "Untappd", "verified_at": "2026-01-01"}}, "source URL"),
        ({"source": {"name": "Untappd", "url": "https://example.test"}}, "verified_at"),
        ({"styles": []}, "at least 1"),
        ({"styles": [definition("a", "One"), definition("a", "Two")]}, "Duplicate canonical"),
        ({"styles": [definition("a", "One"), definition("b", "oNE")]}, "Ambiguous"),
        (
            {"styles": [definition("a", "One"), definition("b", "Two", aliases=[" ONE "])]},
            "Ambiguous",
        ),
        (
            {
                "styles": [
                    definition("a", "One", aliases=["x"]),
                    definition("b", "Two", aliases=["X"]),
                ]
            },
            "Ambiguous",
        ),
        (
            {
                "styles": [
                    definition("a", "One", external_id="1"),
                    definition("b", "Two", external_id="1"),
                ]
            },
            "Duplicate external",
        ),
        ({"styles": [definition("a", "One", family=None)]}, "classification and a family"),
        (
            {"styles": [definition("a", "One", classification="unknown")]},
            "classification and a family",
        ),
        ({"styles": [definition("a", "One", eligible=False)]}, "Active legacy"),
        ({"styles": [definition("a", "One", status="retired")]}, "supporting evidence"),
        (
            {"styles": [definition("a", "One", category="rtd", classification="non_legacy")]},
            "classification and a family",
        ),
        ({"styles": [definition("a", "One", eligible="true")]}, "valid boolean"),
        (
            {"styles": [definition("a", "One", eligible=False, classification="unknown")]},
            "at least one eligible",
        ),
    ],
)
def test_invalid_catalogue(catalogue, change, error):
    path, payload = catalogue
    with pytest.raises(ValueError, match=error):
        read_catalogue(write(path, payload | change))


@pytest.mark.parametrize("contents", ["not JSON", '{"schema_version":1,"schema_version":1}'])
def test_malformed_catalogue(catalogue, contents):
    path, _ = catalogue
    path.write_text(contents)
    with pytest.raises(ValueError):
        read_catalogue(path)


def test_failed_activation_rolls_back_whole_install(client, catalogue):
    path, payload = catalogue
    assert install(path, payload) == "installed"
    with db.SessionLocal.begin() as session:
        session.execute(
            text("""
            CREATE TRIGGER reject_activation BEFORE UPDATE OF active ON style_catalogue_versions
            WHEN NEW.version = '2026-01-16.1' AND NEW.active
            BEGIN SELECT RAISE(ABORT, 'activation failed'); END
        """)
        )
    payload["catalogue_version"] = "2026-01-16.1"
    payload["styles"].append(definition("new", "New Style"))
    with pytest.raises(IntegrityError, match="activation failed"):
        install(path, payload)
    with db.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(StyleCatalogueVersion)) == 1
        assert session.scalar(select(func.count()).select_from(ReferenceStyleRevision)) == 7
        assert session.scalar(select(ReferenceStyle).where(ReferenceStyle.key == "new")) is None
    assert response(client, "summary")["catalogue"]["version"] == "2026-01-15.2"


def test_concurrent_installation(client, catalogue):
    path, payload = catalogue
    write(path, payload)

    def sync():
        with db.SessionLocal() as session:
            return install_catalogue(session, path)

    with ThreadPoolExecutor(max_workers=2) as workers:
        assert sorted(workers.map(lambda _: sync(), range(2))) == ["installed", "unchanged"]


def test_resolver_names_aliases_and_identifier_conflict(client, catalogue):
    assert install(*catalogue) == "installed"
    with db.SessionLocal() as session:
        resolver = ReferenceStyleResolver.load_active(session)
        assert resolver.resolve("  CAFE\u0301\t Ale") == StyleResolution("canonical_name", "ale")
        assert resolver.resolve("HISTORIC  ALE") == StyleResolution("alias", "ale")
        assert resolver.resolve("Cafe Ale") == StyleResolution("unmapped")
        assert resolver.resolve("Café-Ale") == StyleResolution("unmapped")
        assert resolver.resolve(None, "fixture-ale") == StyleResolution("external_id", "ale")
        assert resolver.resolve("Café Ale", "unknown-id") == StyleResolution(
            "canonical_name", "ale"
        )
        assert resolver.resolve("Stout", "fixture-ale") == StyleResolution(
            "conflict", conflicting_keys=("ale", "stout")
        )
    assert response(client, "styles")["styles"][0]["aliases"] == ["Historic  Ale"]


def test_aggregation_scoping_diagnostics_and_inventory(client, catalogue):
    assert install(*catalogue) == "installed"
    local = _user_id()
    beer = _beer("A", style="Café Ale")
    alias = _beer("B", style="Historic Ale")
    same_style_beer = _beer("C")
    inventory = _beer("Stored only", style="Dry Cider")
    with db.SessionLocal.begin() as session:
        other = User(username="other")
        stash = InventorySource(user_id=local, source_system="test", name="stash")
        session.add_all([other, stash])
        session.flush()
        other_id = other.id
        session.add(
            InventoryItem(
                user_id=local,
                inventory_source_id=stash.id,
                source_item_id="stash-1",
                beer_id=inventory,
                quantity=1,
            )
        )
        session.get(Beer, same_style_beer).style_id = session.get(Beer, beer).style_id
        style_ids = [session.get(Beer, key).style_id for key in [beer, alias]]

    for idx, (beer_id, rating) in enumerate(
        [(beer, 4), (beer, None), (alias, None), (same_style_beer, None)]
    ):
        _checkin(local, beer_id, f"account-{idx}", idx, rating)
    _checkin(local, _beer("Local Mead", style="Dry Mead"), "unrated", 5)
    _checkin(other_id, beer, "shared-private", 50)
    _checkin(other_id, _beer("Private Stout", style="Stout"), "private-stout", 25)
    _checkin(other_id, _beer("Private unmapped", style="Private style"), "private-unmapped", 25)
    for idx, name in enumerate(
        ["Unmapped Brew", "Table Wine", "Retired Brew", "Unverified Brew", None]
    ):
        issue = _beer(f"Issue {idx}", style=name)
        _checkin(local, issue, f"issue-{idx}-a", 9)
        _checkin(local, issue, f"issue-{idx}-b", 10)

    summary = response(client, "summary")
    listing = response(client, "styles")
    diagnostics = response(client, "diagnostics")
    combined = response(client, "")
    assert combined["available"] is True
    assert (
        combined["catalogue"]
        == summary["catalogue"]
        == listing["catalogue"]
        == diagnostics["catalogue"]
    )
    assert combined["summary"] == {key: summary[key] for key in combined["summary"]}
    assert combined["styles"] == listing["styles"]
    assert combined["diagnostics"] == diagnostics["observations"]
    assert (
        summary["eligible"],
        summary["completed"],
        summary["missing"],
        summary["percentage"],
    ) == (4, 2, 2, 50)
    assert summary["families"] == [
        {"family": "Ales", "eligible": 2, "completed": 1, "missing": 1},
        {"family": "Cider", "eligible": 1, "completed": 0, "missing": 1},
        {"family": "Mead", "eligible": 1, "completed": 1, "missing": 0},
    ]
    rows = {style["key"]: style for style in listing["styles"]}
    assert set(rows) == {"ale", "stout", "cider", "mead"}
    assert rows["ale"] == {
        "key": "ale",
        "name": "Café Ale",
        "family": "Ales",
        "category": "beer",
        "aliases": ["Historic  Ale"],
        "completed": True,
        "unique_beer_count": 3,
        "checkin_count": 4,
        "observed_style_ids": style_ids,
        "first_checked_in_at": "2026-01-01T00:00:00Z",
        "last_checked_in_at": "2026-01-04T00:00:00Z",
    }
    assert rows["mead"]["completed"]
    assert not rows["stout"]["completed"] and not rows["cider"]["completed"]
    assert (
        rows["cider"]["first_checked_in_at"] is None and rows["cider"]["observed_style_ids"] == []
    )
    issues = {item["kind"]: item for item in diagnostics["observations"]}
    assert set(issues) == {"unmapped", "excluded", "retired", "unclassified", "missing_metadata"}
    for kind, counts in summary["diagnostics"].items():
        assert counts == {"unique_beer_count": 1, "checkin_count": 2}
        assert issues[kind]["unique_beer_count"] == 1 and issues[kind]["checkin_count"] == 2
    assert issues["excluded"]["reference_keys"] == ["wine"]
    assert issues["unmapped"]["observed_name"] == "Unmapped Brew"
    assert issues["missing_metadata"]["observed_style_id"] is None


def test_import_correction_and_catalogue_changes_are_dynamic(client, catalogue):
    path, payload = catalogue
    assert install(path, payload) == "installed"
    service = ImportService()
    event = row("check-1", "beer-1") | {"beer_type": "Historic Ale"}
    assert service.import_checkins(_user_id(), "first.csv", checkin_csv(event)).inserted_count == 1
    assert response(client, "summary")["completed"] == 1
    corrected = event | {
        "beer_type": "Dry Cider",
        "created_at": "2026-10-01T12:00:00Z",
        "timezone_offset": "0",
    }
    assert (
        service.import_checkins(_user_id(), "corrected.csv", checkin_csv(corrected)).updated_count
        == 1
    )
    rows = {style["key"]: style for style in response(client, "styles")["styles"]}
    assert not rows["ale"]["completed"] and rows["cider"]["checkin_count"] == 1
    assert rows["cider"]["first_checked_in_at"] == "2026-10-01T12:00:00Z"

    payload["catalogue_version"] = "2026-01-16.1"
    payload["styles"][2].update(status="retired", eligible=False)
    assert install(path, payload) == "installed"
    assert response(client, "summary")["completed"] == 0
    assert response(client, "diagnostics")["observations"][0]["kind"] == "retired"
    payload["catalogue_version"] = "2026-01-16.2"
    payload["styles"][2].update(
        name="Renamed Cider", aliases=["Dry Cider"], status="active", eligible=True
    )
    assert install(path, payload) == "installed"
    assert response(client, "summary")["completed"] == 1
    with db.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(Checkin)) == 1
        assert list(session.scalars(select(BeerStyle.name).order_by(BeerStyle.id))) == [
            "Historic Ale",
            "Dry Cider",
        ]


def test_migration_upgrade_and_downgrade_preserve_observed_rows(client, catalogue):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["configure_logging"] = False
    config.set_main_option("sqlalchemy.url", str(db.engine.url))
    beer = _beer("Historic", style="Café Ale")
    _checkin(_user_id(), beer, "historic", 2)
    command.downgrade(config, "013_inventory_allocations")
    assert not inspect(db.engine).has_table("reference_styles")
    command.upgrade(config, "head")
    assert install(*catalogue) == "installed"
    assert response(client, "summary")["completed"] == 1
    command.downgrade(config, "013_inventory_allocations")
    with db.SessionLocal() as session:
        assert not inspect(db.engine).has_table("style_catalogue_versions")
        assert session.get(BeerStyle, session.get(Beer, beer).style_id).name == "Café Ale"
        assert (
            session.scalar(select(Checkin.beer_id).where(Checkin.external_id == "historic")) == beer
        )
    command.upgrade(config, "head")
    assert not response(client, "summary")["available"]


def test_completion_snapshot_stays_consistent_when_checkin_commits_during_read(client, catalogue):
    assert install(*catalogue) == "installed"
    local = _user_id()
    beer = _beer("Checked in concurrently", style="Café Ale")
    stored = _beer("Stored concurrently", style="Stout")
    with db.SessionLocal.begin() as session:
        source = _inventory_source(session, local, "test stash")
        item = _inventory_item(session, source, stored, "inventory", 2)
        item_id = item.id
    aggregate_calls = 0

    def insert_before_aggregation(_conn, _cursor, statement, _params, _context, _executemany):
        nonlocal aggregate_calls
        if "GROUP BY beer_styles.id, beer_styles.name" not in statement:
            return
        aggregate_calls += 1
        if aggregate_calls == 1:
            # Commit through another connection after the catalogue read has
            # established the reader's SQLite snapshot, before reading check-ins.
            _checkin(local, beer, "concurrent", 0)
            with db.SessionLocal.begin() as session:
                session.get(InventoryItem, item_id).quantity = 9

    event.listen(db.engine, "before_cursor_execute", insert_before_aggregation)
    try:
        earlier = response(client, "")
        assert aggregate_calls == 1
    finally:
        event.remove(db.engine, "before_cursor_execute", insert_before_aggregation)

    assert earlier["available"]
    assert earlier["summary"]["completed"] == 0
    assert earlier["summary"]["missing"] == 4
    assert all(not row["completed"] for row in earlier["styles"])
    assert not earlier["diagnostics"]
    later = response(client, "")
    assert earlier["inventory"]["styles"]["stout"]["unit_count"] == 2
    assert later["inventory"]["styles"]["stout"]["unit_count"] == 9
    assert later["catalogue"] == earlier["catalogue"]
    assert later["summary"]["completed"] == 1
    assert later["summary"]["families"][0]["completed"] == 1
    assert {row["key"] for row in later["styles"] if row["completed"]} == {"ale"}


def test_beer_explorer_style_id_bound_preserves_expected_matches(client):
    beer = _beer("Linked beer", style="Observed style")
    _checkin(_user_id(), beer, "linked", 0)
    with db.SessionLocal() as session:
        style_id = session.get(Beer, beer).style_id
    url = "/api/v1/explore/beers"
    for ids in (
        [style_id],
        [style_id, style_id],
        [*range(100, 200), style_id],
        [*range(100, 100 + MAX_BEER_STYLE_IDS - 1), style_id],
    ):
        result = client.get(url, params=[("style_id", value) for value in ids])
        assert result.status_code == 200
        assert [item["id"] for item in result.json()["items"]] == [beer]

    over_limit = client.get(url, params=[("style_id", style_id)] * (MAX_BEER_STYLE_IDS + 1))
    assert over_limit.status_code == 422
    for value in ("0", "-1", "unknown", "1.0", "01", "1\n", "9223372036854775808"):
        assert client.get(url, params=[("style_id", value)]).status_code == 422
    assert client.get(url, params=[("brewery_id", 1)] * 101).status_code == 422


def test_reference_style_filter_includes_every_observed_match_beyond_the_limit(client, catalogue):
    assert install(*catalogue) == "installed"
    local = _user_id()
    count = MAX_BEER_STYLE_IDS + 1
    with db.SessionLocal.begin() as session:
        other = User(username="other")
        styles = [
            BeerStyle(name=f"{' ' * (index // 10)}HISTORIC{' ' * (index % 10 + 1)}ALE")
            for index in range(count)
        ]
        styles.extend([BeerStyle(name="CAFE\u0301 Ale"), BeerStyle(name="Cafe Ale")])
        session.add_all([other, *styles])
        session.flush()
        beers = [
            Beer(name=f"Beer {index:03}", style_id=style.id) for index, style in enumerate(styles)
        ]
        beers.append(Beer(name="Other account only", style_id=styles[0].id))
        session.add_all(beers)
        session.flush()
        session.add_all(
            Checkin(
                user_id=other.id if beer is beers[-1] else local,
                beer_id=beer.id,
                source_system="test",
                external_id=str(index),
                occurred_at_utc=datetime(2026, 1, 1, tzinfo=UTC),
            )
            for index, beer in enumerate(beers)
        )
    snapshot = response(client, "")
    matched = next(style for style in snapshot["styles"] if style["key"] == "ale")
    assert len(matched["observed_style_ids"]) == count + 1
    url = "/api/v1/explore/beers"
    filtered = client.get(url, params={"reference_style": "ale"})
    assert filtered.status_code == 200
    assert filtered.json()["total"] == matched["unique_beer_count"] == count + 1
    last_page = client.get(
        url, params={"reference_style": "ale", "page_size": 100, "page": 2, "sort": "name_asc"}
    )
    assert last_page.json()["items"][-1]["name"] == f"Beer {count:03}"
    narrowed = client.get(
        url, params={"reference_style": "ale", "style_id": matched["observed_style_ids"][-1]}
    )
    assert narrowed.json()["total"] == 1
    assert client.get(url, params={"reference_style": "wine"}).status_code == 404
    assert client.get(url, params={"reference_style": "any unknown key"}).status_code == 422


def _inventory_source(session, user_id, name, *, authoritative=True, year=2026):
    source = InventorySource(
        user_id=user_id,
        source_system="test",
        name=name,
        is_authoritative=authoritative,
        created_at=datetime(year, 1, 1, tzinfo=UTC),
    )
    session.add(source)
    session.flush()
    return source


def _inventory_item(session, source, beer, key, quantity, match="exact"):
    item = InventoryItem(
        user_id=source.user_id,
        inventory_source_id=source.id,
        beer_id=beer,
        source_item_id=key,
        quantity=quantity,
        match_status=match,
    )
    session.add(item)
    session.flush()
    return item


def test_dashboard_completion_amsterdam_year_and_catalogue_states(client, catalogue):
    route = "/api/v1/dashboard"
    assert client.get(route).json()["style_completion"] is None
    assert install(*catalogue) == "installed"
    assert client.get(route).json()["style_completion"] == {
        "eligible": 4,
        "completed": 0,
        "missing": 4,
        "percentage": 0,
        "discovered_this_year": 0,
        "inventory_missing_styles": None,
    }
    user_id = _user_id()
    entries = [
        (_beer("Before midnight", style="Café Ale"), datetime(2025, 12, 31, 22, 59, tzinfo=UTC)),
        (_beer("From midnight", style="Stout"), datetime(2025, 12, 31, 23, tzinfo=UTC)),
        (_beer("Through year end", style="Dry Cider"), datetime(2026, 12, 31, 22, 59, tzinfo=UTC)),
        (_beer("Next year", style="Dry Mead"), datetime(2026, 12, 31, 23, tzinfo=UTC)),
        (_beer("Alias rediscovery", style="Historic Ale"), datetime(2026, 2, 1, tzinfo=UTC)),
    ]
    with db.SessionLocal.begin() as session:
        _inventory_source(session, user_id, "empty")
        session.add_all(
            Checkin(
                user_id=user_id,
                source_system="test",
                external_id=f"new-year-{beer}",
                beer_id=beer,
                occurred_at_utc=timestamp,
            )
            for beer, timestamp in entries
        )
    with db.SessionLocal() as session:
        # Amsterdam is already in 2026 while the UTC calendar is still in 2025.
        metric = dashboard_completion(session, user_id, now=datetime(2025, 12, 31, 23, tzinfo=UTC))
        assert metric.discovered_this_year == 2
        assert metric.inventory_missing_styles == 0
        assert (metric.completed, metric.missing, metric.percentage) == (4, 0, 100)


def test_confirmed_inventory_counts_details_and_profile_are_account_scoped(client, catalogue):
    assert install(*catalogue) == "installed"
    local = _user_id()
    stored = _beer("Aged Café", style="Historic Ale", brewery="Brew House")
    second = _beer("Barrel Ale", style="Café Ale")
    other_only = _beer("Private ale")
    ignored = _beer("Other excluded", style="Dry Mead")
    completed = _beer("Tried before", style="Stout")
    _checkin(local, completed, "stout", 1)
    with db.SessionLocal.begin() as session:
        other = User(username="other")
        session.add(other)
        session.flush()
        session.get(Beer, other_only).style_id = session.get(Beer, second).style_id
        older = _inventory_source(session, local, "older")
        active = _inventory_source(session, local, "active")
        later_edited = _inventory_source(session, local, "newer id older date", year=2025)
        newer = _inventory_source(
            session, local, "non-authoritative", authoritative=False, year=2027
        )
        private = _inventory_source(session, other.id, "private", year=2027)
        _inventory_item(session, older, ignored, "old", 20)
        _inventory_item(session, newer, ignored, "non-authoritative", 30)
        _inventory_item(session, later_edited, ignored, "older-date", 25)
        _inventory_item(session, private, other_only, "private", 40)
        _inventory_item(session, active, ignored, "zero", 0)
        _inventory_item(session, active, ignored, "ambiguous", 30, "ambiguous")
        _inventory_item(session, active, ignored, "unmatched", 30, "unmatched")
        _inventory_item(session, active, completed, "completed", 15)
        first = _inventory_item(session, active, stored, "row-one", 5)
        duplicate = _inventory_item(session, active, stored, "row-two", 4, "external_id")
        _inventory_item(session, active, second, "row-three", 3)
        cellar = Location(user_id=local, name="Cellar")
        session.add(cellar)
        session.flush()
        shelf = Location(user_id=local, name="Shelf A", parent_id=cellar.id)
        session.add(shelf)
        session.flush()
        session.add_all(
            [
                InventoryAllocation(
                    user_id=local, inventory_item_id=first.id, location_id=cellar.id, quantity=1
                ),
                InventoryAllocation(
                    user_id=local, inventory_item_id=first.id, location_id=shelf.id, quantity=3
                ),
                InventoryAllocation(
                    user_id=local, inventory_item_id=duplicate.id, location_id=shelf.id, quantity=2
                ),
            ]
        )
        source_id = active.id

    snapshot = response(client, "")
    assert snapshot["summary"]["completed"] == 1
    assert snapshot["inventory"] == {
        "status": "known",
        "source_id": source_id,
        "represented_styles": 1,
        "unique_beer_count": 2,
        "unit_count": 12,
        "styles": {"ale": {"unique_beer_count": 2, "unit_count": 12}},
    }
    assert (
        client.get("/api/v1/dashboard").json()["style_completion"]["inventory_missing_styles"] == 1
    )

    route = f"{PREFIX}/inventory/beers"
    params = {
        "style_key": "ale",
        "catalogue_checksum": snapshot["catalogue"]["checksum"],
        "page_size": 1,
    }
    page = client.get(route, params=params)
    assert page.status_code == 200, page.text
    result = page.json()
    assert (result["total"], result["unit_count"], result["source_id"]) == (2, 12, source_id)
    (first,) = result["items"]
    assert (first["id"], first["brewery"], first["unit_count"], first["unallocated_units"]) == (
        stored,
        "Brew House",
        9,
        3,
    )
    assert [(row["location"]["path"], row["quantity"]) for row in first["allocations"]] == [
        ("Cellar", 1),
        ("Cellar → Shelf A", 5),
    ]
    assert client.get(route, params=params | {"page": 2}).json()["items"][0]["id"] == second
    assert client.get(route, params=params | {"style_key": "stout"}).status_code == 409
    assert client.get(route, params=params | {"catalogue_checksum": "0" * 64}).status_code == 409
    assert client.get(route, params=params | {"page_size": 51}).status_code == 422

    profile = f"/api/v1/explore/beers/{stored}"
    assert client.get(profile).status_code == 404
    accessible = client.get(profile, params={"inventory": "true"})
    assert accessible.status_code == 200, accessible.text
    assert accessible.json()["checkin_count"] == 0
    assert accessible.json()["first_checked_in_at"] is None
    assert client.get(f"/api/v1/explore/beers/{other_only}?inventory=true").status_code == 404
    assert client.get(f"/api/v1/explore/beers/{ignored}?inventory=true").status_code == 404
    path, payload = catalogue
    assert install(path, payload | {"catalogue_version": "2026-01-15.3"}) == "installed"
    assert client.get(route, params=params).status_code == 409


@pytest.mark.parametrize(
    ("kind", "name"),
    [
        ("unmapped", "Other"),
        ("excluded", "Table Wine"),
        ("retired", "Retired Brew"),
        ("unclassified", "Unverified Brew"),
        ("missing_metadata", None),
        ("missing_metadata", "   "),
        ("conflict", "Conflicting name"),
    ],
)
def test_diagnostic_beer_details_and_explorer_filter(client, catalogue, monkeypatch, kind, name):
    assert install(*catalogue) == "installed"
    if kind == "conflict":
        original = ReferenceStyleResolver.resolve

        def resolve(self, observed_name, external_id=None):
            # Valid installed catalogues prevent ambiguous names. Inject the resolver's
            # conflict outcome to exercise the shared classification and drilldown.
            if observed_name == name:
                return StyleResolution("conflict", conflicting_keys=("ale", "stout"))
            return original(self, observed_name, external_id)

        monkeypatch.setattr(ReferenceStyleResolver, "resolve", resolve)
    local = _user_id()
    first = _beer("Same name", style=name, brewery="Brewery")
    second = _beer("Same name")
    private = _beer("Private beer")
    with db.SessionLocal.begin() as session:
        other = User(username="other")
        session.add(other)
        session.flush()
        other_id = other.id
        style_id = session.get(Beer, first).style_id
        for beer in (second, private):
            session.get(Beer, beer).style_id = style_id
    _checkin(local, first, "first", 1)
    _checkin(local, first, "last", 3)
    _checkin(local, second, "second", 2)
    _checkin(other_id, private, "private", 1)
    _checkin(local, _beer("Completed beer", style="Stout"), "completed", 4)

    snapshot = response(client, "")
    (observation,) = snapshot["diagnostics"]
    assert (observation["kind"], observation["observed_style_id"]) == (kind, style_id)
    identity = f"{kind}:{style_id if style_id is not None else 'null'}"
    assert observation["diagnostic_id"] == identity
    route = f"{PREFIX}/diagnostics/beers"
    params = {
        "diagnostic": identity,
        "catalogue_checksum": snapshot["catalogue"]["checksum"],
        "page_size": 1,
    }
    result = client.get(route, params=params)
    assert result.status_code == 200, result.text
    data = result.json()
    assert (data["total"], data["checkin_count"]) == (2, 3)
    assert data["items"] == [
        {
            "id": first,
            "name": "Same name",
            "brewery": "Brewery",
            "observed_name": None if kind == "missing_metadata" else name,
            "checkin_count": 2,
            "first_checked_in_at": "2026-01-02T00:00:00Z",
            "last_checked_in_at": "2026-01-04T00:00:00Z",
        }
    ]
    assert client.get(route, params=params | {"page": 2}).json()["items"][0]["id"] == second
    assert client.get(route, params=params | {"catalogue_checksum": "0" * 64}).status_code == 409
    assert client.get(route, params=params | {"diagnostic": "unmapped:42"}).status_code == 409
    explorer = "/api/v1/explore/beers"
    assert client.get(explorer, params={"diagnostic": "broken"}).status_code == 422
    assert (
        client.get(explorer, params={"diagnostic": "unmapped:9999999999999999999"}).status_code
        == 422
    )
    assert client.get(explorer, params={"diagnostic": "unmapped:42"}).status_code == 404
    beers = client.get(explorer, params={"diagnostic": identity, "search": "Same name"}).json()
    assert {row["id"] for row in beers["items"]} == {first, second}
    assert (
        client.get(explorer, params={"diagnostic": identity, "style_id": [999]}).json()["total"]
        == 0
    )
