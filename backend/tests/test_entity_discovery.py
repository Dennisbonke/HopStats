from datetime import datetime

import pytest
from sqlalchemy import event, select

from backend.app import db
from backend.app.models import (
    Beer,
    BeerStyle,
    Brewery,
    Checkin,
    InventoryItem,
    InventorySource,
    User,
)

ANALYTICS = "/api/v1/analytics/checkins"
PERIOD = {"start": "2026-03-29", "end": "2026-03-30", "timezone": "Europe/Amsterdam"}


def payload(client, path, **params):
    response = client.get(path, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def checkin(user_id, beer_id, key, moment):
    return Checkin(
        user_id=user_id,
        beer_id=beer_id,
        source_system="test",
        external_id=key,
        occurred_at_utc=datetime.fromisoformat(moment),
    )


@pytest.fixture
def history(client):
    with db.SessionLocal.begin() as session:
        owner = session.scalar(select(User.id).where(User.username == "local"))
        other = User(username="second-account")
        kinds = ["previous", "new", "historical", "future", "other", "inventory"]
        breweries = {
            key: Brewery(
                source_system="test",
                external_id=key,
                name="Shared name" if key in {"new", "previous"} else key,
            )
            for key in kinds
        }
        styles = {key: BeerStyle(name=f"Observed {key}") for key in kinds}
        session.add_all([other, *breweries.values(), *styles.values()])
        session.flush()
        beers = {
            key: Beer(
                source_system="test",
                external_id=key,
                name=key,
                brewery_id=breweries[key].id,
                style_id=styles[key].id,
            )
            for key in kinds
        }
        beers.update(
            another=Beer(
                source_system="test",
                external_id="another",
                name="Second beer",
                brewery_id=breweries["new"].id,
                style_id=styles["new"].id,
            ),
            no_brewery=Beer(
                source_system="test",
                external_id="no-brewery",
                name="Missing brewery",
                style_id=styles["new"].id,
            ),
            no_style=Beer(
                source_system="test",
                external_id="no-style",
                name="Missing style",
                brewery_id=breweries["previous"].id,
            ),
        )
        session.add_all(beers.values())
        session.flush()
        source = InventorySource(user_id=owner, source_system="test", name="Inventory")
        session.add(source)
        session.flush()
        session.add(
            InventoryItem(
                user_id=owner,
                inventory_source_id=source.id,
                source_item_id="inventory",
                beer_id=beers["inventory"].id,
                quantity=1,
            )
        )
        entries = [
            (owner, "previous", "2026-03-28T22:59:59.999999"),
            (owner, "previous", "2026-03-29T02:05:00"),
            (owner, "new", "2026-03-28T23:00:00"),
            (owner, "new", "2026-03-29T12:05:00"),
            (owner, "another", "2026-03-30T21:59:59.999999"),
            (owner, "historical", "2025-01-01T10:00:00"),
            (owner, "future", "2026-03-30T22:00:00"),
            (owner, "no_brewery", "2026-03-29T15:00:00"),
            (owner, "no_style", "2026-03-29T15:00:00"),
            (other.id, "new", "2025-01-01T10:00:00"),
            (other.id, "other", "2026-03-29T15:00:00"),
        ]
        session.add_all(
            checkin(user_id, beers[beer].id, str(index), moment)
            for index, (user_id, beer, moment) in enumerate(entries)
        )
        return {
            "owner": owner,
            "beer": beers["inventory"].id,
            "breweries": {key: entity.id for key, entity in breweries.items()},
            "styles": {key: entity.id for key, entity in styles.items()},
        }


@pytest.mark.parametrize("kind", ["breweries", "styles"])
def test_period_counts_match_entity_populations(client, history, kind):
    overview = payload(client, ANALYTICS, **PERIOD)
    assert overview["summary"]["total_checkins"] == 6
    counts = overview[kind]
    assert counts == {"distinct": 2, "new": 1, "previously_discovered": 1}
    ids = history[kind]
    results = {}
    endpoint = f"/api/v1/explore/{kind}"
    for key, classification in (
        ("distinct", "all"),
        ("new", "new"),
        ("previously_discovered", "previous"),
    ):
        result = payload(client, endpoint, **PERIOD, discovery=classification, sort="name_asc")
        results[key] = {row["id"] for row in result["items"]}
        assert result["total"] == counts[key] == len(results[key])

    assert results["new"] == {ids["new"]}
    assert results["previously_discovered"] == {ids["previous"]}
    assert results["new"].isdisjoint(results["previously_discovered"])
    assert results["new"] | results["previously_discovered"] == results["distinct"]
    assert counts["distinct"] == counts["new"] + counts["previously_discovered"]

    first = payload(client, endpoint, **PERIOD, sort="checkins_desc", page_size=1)
    second = payload(client, endpoint, **PERIOD, sort="checkins_desc", page_size=1, page=2)
    assert first["total"] == second["total"] == 2
    assert first["items"][0]["id"] != second["items"][0]["id"]
    previous = payload(
        client,
        endpoint,
        **PERIOD,
        discovery="previous",
        search="Shared" if kind == "breweries" else "previous",
        min_checkins=2,
    )
    assert [row["id"] for row in previous["items"]] == [ids["previous"]]
    assert previous["items"][0]["checkin_count"] >= 2  # Lifetime, including the earlier check-in.
    assert payload(client, endpoint, **PERIOD, discovery="previous", min_checkins=4)["total"] == 0
    assert payload(client, endpoint)["total"] == 4
    assert payload(client, endpoint, discovery="new")["total"] == 4
    assert payload(client, endpoint, discovery="previous")["total"] == 0
    assert payload(client, ANALYTICS)[kind] == {"distinct": 4, "new": 4, "previously_discovered": 0}
    assert payload(client, ANALYTICS, start="2026-01-01", end="2026-01-02")[kind] == {
        "distinct": 0,
        "new": 0,
        "previously_discovered": 0,
    }


@pytest.mark.parametrize("kind", ["breweries", "styles"])
def test_empty_and_invalid_entity_periods(client, kind):
    assert payload(client, ANALYTICS)[kind] == {"distinct": 0, "new": 0, "previously_discovered": 0}
    assert payload(client, f"/api/v1/explore/{kind}", **PERIOD)["total"] == 0
    for query in (
        "start=2026-02-30",
        "end=2026",
        "start=2026-03-31&end=2026-03-29",
        "start=0001-01-01",
        "timezone=Mars/Olympus",
        "discovery=repeat",
        "discovery=new&discovery=previous",
    ):
        assert client.get(f"/api/v1/explore/{kind}?{query}").status_code == 422


@pytest.mark.parametrize("source", ["analytics", "breweries", "styles"])
def test_entity_statistics_share_a_wal_snapshot(client, history, source):
    inserted = False

    def before_read(_conn, _cursor, statement, _params, _context, _executemany):
        nonlocal inserted
        marker = "FILTER (WHERE" if source == "analytics" else " LIMIT "
        if marker not in statement.replace("\n", " ") or inserted:
            return
        inserted = True
        with db.SessionLocal.begin() as writer:
            writer.add(
                checkin(history["owner"], history["beer"], "concurrent", "2026-03-30T12:00:00")
            )

    endpoint = ANALYTICS if source == "analytics" else f"/api/v1/explore/{source}"
    event.listen(db.engine, "before_cursor_execute", before_read)
    try:
        before = payload(client, endpoint, **PERIOD)
    finally:
        event.remove(db.engine, "before_cursor_execute", before_read)
    assert inserted
    after = payload(client, endpoint, **PERIOD)
    if source == "analytics":
        assert before["summary"]["total_checkins"] + 1 == after["summary"]["total_checkins"]
        for kind in ("breweries", "styles"):
            assert before[kind]["distinct"] == 2
            assert after[kind]["distinct"] == 3
    else:
        assert before["total"] == len(before["items"]) == 2
        assert after["total"] == len(after["items"]) == 3
