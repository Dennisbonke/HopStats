from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, func, select, text
from sqlalchemy.exc import IntegrityError
from test_locations import local_user_id, stash_csv, stash_row

from backend.app.db import SessionLocal
from backend.app.models import InventoryAllocation, InventoryItem, Location, User
from backend.app.schemas.inventory import AllocationInput
from backend.app.services.import_service import ImportService
from backend.app.services.inventory import InventoryService
from backend.app.services.location_resolution import LocationResolver
from backend.app.services.locations import LocationService


def allocations(item):
    return {row["location"]["name"]: row["quantity"] for row in item["allocations"]}


def replace(client, item, rows):
    return client.put(
        f"/api/v1/inventory/{item['id']}/allocations",
        json={
            "revision": item["allocation_revision"],
            "allocations": [
                {"location_id": location, "quantity": quantity} for location, quantity in rows
            ],
        },
    )


@pytest.fixture
def storage(client):
    with SessionLocal() as session:
        service = LocationService(session)
        user_id = local_user_id()
        parent = service.create_location(user_id, "Storage")
        a = service.create_location(user_id, "Plastic bak HQ", parent.id)
        b = service.create_location(user_id, "Guild doos juni 2026", parent.id)
        c = service.create_location(user_id, "Cellar")
        service.create_alias(user_id, a.id, "Old bin")
        service.create_rule(user_id, a.id, "Bin:", "prefix")
        service.create_alias(user_id, b.id, "Packing list archive")
        session.commit()
        return parent.id, a.id, b.id, c.id


def test_structured_matching_matrix_and_legacy_rules(storage):
    parent, a, b, _ = storage
    alias_notes = "Plastic bak HQ\nPurchased in June 2026"
    rule_notes = "Plastic bak HQ\nSummer stock"
    conflicting_notes = "Plastic bak HQ\nBack from the shop"
    repeated_notes = "Plastic bak HQ\nPlastic bak HQ"
    ambiguous_notes = "Cellar\nPurchased in June 2026"
    multi_notes = "Old bin\nGuild doos juni 2026"
    user_id = local_user_id()
    with SessionLocal() as session:
        service = LocationService(session)
        service.create_location(user_id, "Cellar", parent)
        service.create_alias(user_id, a, alias_notes)
        service.create_rule(user_id, a, rule_notes, "exact")
        service.create_alias(user_id, b, conflicting_notes)
        service.create_alias(user_id, a, repeated_notes)
        service.create_alias(user_id, a, ambiguous_notes)
        service.create_alias(user_id, b, multi_notes)
        resolver = LocationResolver(session, user_id)
        cases = [
            (1, "Plastic bak HQ", {a: 1}, "resolved"),
            (3, "Old bin", {a: 3}, "resolved"),
            (2, "Plastic bak HQ\nGuild doos juni 2026", {a: 1, b: 1}, "resolved"),
            (
                3,
                " Plastic bak HQ \r\n\r\nOld bin\r\nGuild doos juni 2026 ",
                {a: 2, b: 1},
                "resolved",
            ),
            (2, "Old bin\rOld bin", {a: 2}, "resolved"),
            (3, "Old bin\nGuild doos juni 2026", {a: 1, b: 1}, "partial"),
            (2, "Old bin\nunknown", {a: 1}, "partial"),
            (3, "Old bin\nunknown", {a: 1}, "partial"),
            (1, "Old bin\nGuild doos juni 2026", {}, "ambiguous"),
            (2, "Old bin\nGuild doos juni 2026\nStorage", {}, "ambiguous"),
            (2, "Unknown", {}, "unresolved"),
            (2, "  \r\n ", {}, "unresolved"),
            (2, "Cellar\nUnknown", {}, "ambiguous"),
            (2, "Old bin\nCellar", {a: 1}, "partial"),
            (3, "Bin: summer stock", {a: 3}, "resolved"),
            (1, alias_notes, {a: 1}, "resolved"),
            (2, alias_notes, {a: 1}, "partial"),
            (1, rule_notes, {a: 1}, "resolved"),
            (1, conflicting_notes, {}, "ambiguous"),
            (1, repeated_notes, {}, "ambiguous"),
            (1, ambiguous_notes, {}, "ambiguous"),
            (1, multi_notes, {}, "ambiguous"),
            (2, multi_notes, {a: 1, b: 1}, "resolved"),
            (1, "Plastic bak HQ\nNo matching alias", {}, "ambiguous"),
            (3, "Packing list\narchive", {b: 3}, "resolved"),
            (2, "Old bin, Guild doos juni 2026", {}, "unresolved"),
            (2, "2x Old bin", {}, "unresolved"),
        ]
        for quantity, notes, expected, status in cases:
            result = resolver.allocate(notes, quantity)
            assert (result.quantities, result.status) == (expected, status), (quantity, notes)


def test_allocation_ownership_and_database_cascades(client, storage):
    _, a, b, c = storage
    user_id = local_user_id()
    run = ImportService().import_inventory(
        user_id, "stash.csv", stash_csv(stash_row("owned", "Plastic bak HQ", "3")), True
    )
    assert run.status == "completed"
    with SessionLocal() as session:
        item_id = session.scalar(select(InventoryItem.id))
        automatic = session.get(InventoryAllocation, (item_id, a))
        assert (automatic.user_id, automatic.quantity) == (user_id, 3)

        other = User(username="second-account")
        session.add(other)
        session.flush()
        outside = LocationService(session).create_location(other.id, "Private shelf")
        other_id, outside_id = other.id, outside.id
        # Both FK directions must reject a write regardless of which owner is supplied.
        for invalid_owner in (user_id, other_id):
            with pytest.raises(IntegrityError, match="FOREIGN KEY"), session.begin_nested():
                session.add(
                    InventoryAllocation(
                        inventory_item_id=item_id,
                        location_id=outside_id,
                        user_id=invalid_owner,
                        quantity=1,
                    )
                )
                session.flush()

        automatic.quantity = 1
        session.add_all(
            InventoryAllocation(
                inventory_item_id=item_id, location_id=location_id, user_id=user_id, quantity=1
            )
            for location_id in (b, c)
        )
        session.flush()
        assert session.get(InventoryAllocation, (item_id, b)).user_id == user_id

        # Core deletes bypass the ORM relationship so both cascades are tested in SQLite.
        session.execute(delete(Location.__table__).where(Location.id == c))
        assert session.scalars(
            select(InventoryAllocation.location_id).order_by(InventoryAllocation.location_id)
        ).all() == [a, b]
        session.execute(delete(InventoryItem.__table__).where(InventoryItem.id == item_id))
        assert session.scalars(select(InventoryAllocation.location_id)).all() == []


def test_reconciliation_preserves_compatible_whole_note_alias(client, storage):
    _, a, _, _ = storage
    user_id = local_user_id()
    notes = "Plastic bak HQ\nPurchased in June 2026"
    ImportService().import_inventory(
        user_id, "stash.csv", stash_csv(stash_row("descriptive", notes)), True
    )
    endpoint = "/api/v1/inventory"
    assert client.get(endpoint).json()["items"][0]["location_resolution_status"] == "ambiguous"
    assert client.post(f"/api/v1/locations/{a}/aliases", json={"alias": notes}).status_code == 201
    item = client.get(endpoint).json()["items"][0]
    assert item["location_resolution_status"] == "resolved"
    assert allocations(item) == {"Plastic bak HQ": 1}
    assert item["notes"] == notes


def test_allocations_scoped_totals_edit_validation_and_reset(client, storage):
    parent, a, b, c = storage
    notes = "  Plastic bak HQ\r\nGuild doos juni 2026  "
    first = stash_row("one", notes, "3")
    second = {**first, "item_id": "two", "notes": "Storage", "quantity": "2"}
    ImportService().import_inventory(local_user_id(), "stash.csv", stash_csv(first, second), True)
    endpoint = "/api/v1/inventory"
    items = client.get(endpoint).json()["items"]
    item = next(row for row in items if row["source_item_id"] == "one")
    assert item["notes"] == notes
    assert item["quantity"] == 3
    assert item["allocated_quantity"] == 2
    assert item["unallocated_quantity"] == 1
    assert item["location_resolution_status"] == "partial"
    assert item["allocation_method"] == "automatic"
    assert item["location_filtered_quantity"] is None
    assert allocations(item) == {"Plastic bak HQ": 1, "Guild doos juni 2026": 1}

    for location, units in [(a, 1), (b, 1), (parent, 2)]:
        result = client.get(f"{endpoint}?location_id={location}").json()
        scoped = next(row for row in result["items"] if row["id"] == item["id"])
        assert scoped["location_filtered_quantity"] == units
        assert scoped["quantity"] == 3
        assert allocations(scoped) == allocations(item)
    direct = client.get(f"{endpoint}?location_id={parent}&include_descendants=false").json()
    assert [row["source_item_id"] for row in direct["items"]] == ["two"]
    root = client.get(f"/api/v1/locations/{parent}").json()
    assert (root["record_count"], root["total_units"], root["unique_beers"]) == (2, 4, 1)
    unresolved = client.get(f"{endpoint}?unresolved=true").json()
    assert [row["id"] for row in unresolved["items"]] == [item["id"]]

    with SessionLocal() as session:
        other = User(username="other")
        session.add(other)
        session.flush()
        outside = LocationService(session).create_location(other.id, "Private shelf")
        session.commit()
        outside_id = outside.id

    detail = f"{endpoint}/{item['id']}"
    for rows in (
        [(a, 0)],
        [(a, -1)],
        [(a, 1.5)],
        [(a, 1.0)],
        [(a, True)],
        [(a, 1), (a, 1)],
        [(a, 2), (b, 2)],
        [(outside_id, 1)],
        [(9999, 1)],
    ):
        assert replace(client, item, rows).status_code == 422
        assert client.get(detail).json() == item

    user_id = local_user_id()
    with SessionLocal() as session:
        session.execute(
            text(f"""
            CREATE TEMP TRIGGER fail_allocation BEFORE INSERT ON inventory_allocations
            WHEN NEW.location_id = {c}
            BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END
        """)
        )
        with pytest.raises(IntegrityError, match="synthetic write failure"):
            InventoryService(session).update_allocations(
                user_id,
                item["id"],
                item["allocation_revision"],
                [
                    AllocationInput(location_id=a, quantity=2),
                    AllocationInput(location_id=c, quantity=1),
                ],
            )
        session.rollback()
        session.execute(text("DROP TRIGGER fail_allocation"))
    assert client.get(detail).json() == item

    response = replace(client, item, [(a, 3)])
    assert response.status_code == 200
    manual = response.json()
    assert (manual["allocation_method"], manual["location_resolution_status"]) == (
        "manual",
        "resolved",
    )
    assert manual["notes"] == notes
    assert manual["quantity"] == 3
    assert replace(client, item, [(b, 1)]).status_code == 409
    partial = replace(client, manual, [(a, 1)]).json()
    assert allocations(partial) == {"Plastic bak HQ": 1}
    assert partial["unallocated_quantity"] == 2
    scoped = client.get(f"{endpoint}?location_id={parent}&sort=quantity_desc&group_by=style").json()
    assert [row["source_item_id"] for row in scoped["items"]] == ["two", "one"]
    reset = client.post(
        f"{detail}/allocations/reset", json={"revision": partial["allocation_revision"]}
    ).json()
    assert reset["allocation_method"] == "automatic"
    assert allocations(reset) == allocations(item)
    dashboard = client.get("/api/v1/dashboard").json()
    assert (dashboard["inventory_units"], dashboard["unique_inventory_beers"]) == (5, 1)


def test_reimport_manual_overrides_and_location_changes(client, storage):
    _, a, b, c = storage
    user_id = local_user_id()
    original = "Plastic bak HQ\nGuild doos juni 2026"

    def snapshot(notes, quantity="2"):
        run = ImportService().import_inventory(
            user_id,
            "stash.csv",
            stash_csv(stash_row("manual", notes, quantity), stash_row("auto", "New alias")),
            True,
            allow_undated=True,
        )
        assert run.status == "completed"

    def item(source_id="manual"):
        return next(
            row
            for row in client.get("/api/v1/inventory").json()["items"]
            if row["source_item_id"] == source_id
        )

    snapshot(original)
    assert item()["location_resolution_status"] == "resolved"
    empty = replace(client, item(), []).json()
    snapshot(original)
    assert item() == empty
    adjusted = "  Plastic   bak HQ \r\n \r\n Guild doos juni 2026  "
    snapshot(adjusted)
    assert (item()["notes"], item()["allocation_method"], item()["allocations"]) == (
        adjusted,
        "manual",
        [],
    )
    assert replace(client, empty, [(b, 1)]).status_code == 409

    assert replace(client, item(), [(b, 1), (c, 1)]).status_code == 200
    alias = client.post(f"/api/v1/locations/{a}/aliases", json={"alias": "New alias"})
    assert alias.status_code == 201
    assert allocations(item("auto")) == {"Plastic bak HQ": 1}
    assert (
        client.patch(
            f"/api/v1/locations/{a}/aliases/{alias.json()['alias']['id']}",
            json={"alias": "Changed alias"},
        ).status_code
        == 200
    )
    assert allocations(item("auto")) == {}
    assert (
        client.patch(
            f"/api/v1/locations/{b}", json={"name": "Guild", "parent_id": None}
        ).status_code
        == 200
    )
    before_delete = item()
    assert allocations(before_delete) == {"Guild": 1, "Cellar": 1}
    assert client.delete(f"/api/v1/locations/{c}").status_code == 204
    assert replace(client, before_delete, [(b, 2)]).status_code == 409
    assert item()["allocation_method"] == "manual"
    assert item()["unallocated_quantity"] == 1

    assert (
        client.patch(f"/api/v1/locations/{b}", json={"name": "Guild doos juni 2026"}).status_code
        == 200
    )
    snapshot(adjusted, "1")
    assert item()["allocation_method"] == "automatic"
    assert item()["location_resolution_status"] == "ambiguous"
    assert replace(client, item(), [(a, 1)]).status_code == 200
    snapshot("Guild doos juni 2026", "1")
    assert item()["allocation_method"] == "automatic"
    assert allocations(item()) == {"Guild doos juni 2026": 1}

    ImportService().import_inventory(
        user_id, "stash.csv", stash_csv(stash_row("auto", "")), True, allow_undated=True
    )
    with SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(InventoryAllocation)) == 0


def test_migration_rematches_populated_inventory_and_refuses_lossy_downgrade(tmp_path):
    url = f"sqlite:///{tmp_path / 'previous.sqlite3'}"
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.attributes["configure_logging"] = False
    config.set_main_option("sqlalchemy.url", url)
    previous = "012_import_metric_snaps"
    command.upgrade(config, previous)
    engine = create_engine(url)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "INSERT INTO users (id, username, created_at) VALUES (1, 'legacy', '2026-01-01')"
        )
        connection.exec_driver_sql(
            "INSERT INTO locations (id, user_id, parent_id, name) "
            "VALUES (1, 1, NULL, 'Root'), (2, 1, 1, 'Box')"
        )
        connection.exec_driver_sql(
            "INSERT INTO location_aliases (id, user_id, location_id, alias, normalized_alias) "
            "VALUES (1, 1, 2, 'Shelf', 'shelf'), (2, 1, 2, 'Box Purchased in June', "
            "'box purchased in june')"
        )
        connection.exec_driver_sql(
            "INSERT INTO beers (id, name, created_at, updated_at) "
            "VALUES (1, 'Beer', '2026-01-01', '2026-01-01')"
        )
        connection.exec_driver_sql("""INSERT INTO inventory_sources
            (id, user_id, source_system, name, is_authoritative, created_at)
            VALUES (1, 1, 'untappd_stash', 'Untappd stash', 1, '2026-01-01')""")
        connection.execute(
            text("""INSERT INTO inventory_items
                (id, user_id, inventory_source_id, beer_id, source_item_id, notes,
                 quantity, location_id, location_assignment_kind, location_resolution_status,
                 match_status, imported_at)
                VALUES (:id, 1, 1, 1, :id, :notes, :quantity, :location,
                        :kind, :status, 'unmatched', '2026-01-01')"""),
            [
                dict(
                    id=1, notes="Root", quantity=2, location=2, kind="explicit", status="resolved"
                ),
                dict(
                    id=2, notes="Shelf", quantity=3, location=2, kind="automatic", status="resolved"
                ),
                dict(
                    id=3,
                    notes="Root\nShelf",
                    quantity=2,
                    location=None,
                    kind="automatic",
                    status="ambiguous",
                ),
                dict(
                    id=4,
                    notes="Root\nShelf",
                    quantity=1,
                    location=None,
                    kind="automatic",
                    status="ambiguous",
                ),
                dict(
                    id=5,
                    notes="Box\nPurchased in June",
                    quantity=1,
                    location=2,
                    kind="automatic",
                    status="resolved",
                ),
            ],
        )
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert connection.exec_driver_sql(
            "SELECT inventory_item_id, user_id, location_id, quantity "
            "FROM inventory_allocations ORDER BY 1, 3"
        ).all() == [(1, 1, 2, 2), (2, 1, 2, 3), (3, 1, 1, 1), (3, 1, 2, 1), (5, 1, 2, 1)]
        assert connection.exec_driver_sql(
            "SELECT beer_id, notes, quantity, location_assignment_kind, location_resolution_status "
            "FROM inventory_items ORDER BY id"
        ).all() == [
            (1, "Root", 2, "explicit", "resolved"),
            (1, "Shelf", 3, "automatic", "resolved"),
            (1, "Root\nShelf", 2, "automatic", "resolved"),
            (1, "Root\nShelf", 1, "automatic", "ambiguous"),
            (1, "Box\nPurchased in June", 1, "automatic", "resolved"),
        ]
        assert connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
    with pytest.raises(RuntimeError, match="multi-location"):
        command.downgrade(config, previous)
    with engine.begin() as connection:
        assert (
            connection.exec_driver_sql("SELECT count(*) FROM inventory_allocations").scalar() == 5
        )
        connection.exec_driver_sql("DELETE FROM inventory_allocations WHERE inventory_item_id = 3")
    command.downgrade(config, previous)
    with engine.connect() as connection:
        assert connection.exec_driver_sql(
            "SELECT location_id FROM inventory_items ORDER BY id"
        ).all() == [
            (2,),
            (2,),
            (None,),
            (None,),
            (2,),
        ]
    engine.dispose()
