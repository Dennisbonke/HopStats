import csv
from io import StringIO

from sqlalchemy import select

from backend.app.db import SessionLocal
from backend.app.models import Beer, Brewery, Checkin, ImportError, ImportRun, User, Venue
from backend.app.services.import_service import ImportService


def checkin_csv(*rows: dict[str, str]) -> bytes:
    fields = [
        "beer_name",
        "brewery_name",
        "beer_type",
        "beer_abv",
        "beer_ibu",
        "comment",
        "venue_name",
        "venue_city",
        "venue_state",
        "venue_country",
        "venue_lat",
        "venue_lng",
        "venue_id",
        "rating_score",
        "created_at",
        "timezone_offset",
        "purchase_venue",
        "serving_type",
        "checkin_id",
        "bid",
        "brewery_id",
        "photo_url",
        "tagged_friends",
    ]
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=fields)
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode()


def row(checkin_id: str, bid: str, comment: str = "", rating: str = "") -> dict[str, str]:
    return {
        "beer_name": "Pilsner",
        "brewery_name": "Hop Works",
        "beer_type": "Pilsner",
        "beer_abv": "5.0",
        "beer_ibu": "25",
        "comment": comment,
        "rating_score": rating,
        "created_at": "2026-09-29T20:00:00-07:00",
        "timezone_offset": "-420",
        "serving_type": "Draft",
        "checkin_id": checkin_id,
        "bid": bid,
        "brewery_id": "brew-1",
        "tagged_friends": "friend",
    }


def local_user_id() -> int:
    with SessionLocal() as session:
        return session.scalar(select(User.id).where(User.username == "local"))


def test_checkin_import_is_idempotent_and_updates_changed_records(client):
    service = ImportService()
    payload = checkin_csv(row("check-1", "beer-1", "first", "4.0"), row("check-2", "beer-1"))
    first = service.import_checkins(local_user_id(), "checkins.csv", payload)
    assert (first.status, first.inserted_count, first.updated_count, first.unchanged_count) == (
        "completed",
        2,
        0,
        0,
    )
    second = service.import_checkins(local_user_id(), "checkins.csv", payload)
    assert (second.inserted_count, second.updated_count, second.unchanged_count) == (0, 0, 2)

    changed = service.import_checkins(
        local_user_id(), "checkins.csv", checkin_csv(row("check-1", "beer-1", "changed", "4.5"))
    )
    assert (changed.inserted_count, changed.updated_count, changed.unchanged_count) == (0, 1, 0)
    with SessionLocal() as session:
        assert session.query(Checkin).count() == 2
        checkin = session.scalar(select(Checkin).where(Checkin.external_id == "check-1"))
        assert checkin.comment == "changed"
        assert checkin.rating == 4.5
        assert session.query(Beer).count() == 1
        assert session.query(Brewery).count() == 1


def test_timestamp_reimport_preserves_identity_and_updates_reporting_buckets(client):
    service = ImportService()
    user_id = local_user_id()
    source = dict(
        row("check-1", "beer-1"),
        created_at="2026-07-12T00:15:00+02:00",
        timezone_offset="2",
    )
    correct = dict(
        row("check-2", "beer-2"),
        created_at="2026-07-12T12:15:00+02:00",
        timezone_offset="2",
    )
    without_embedded_offset = dict(source, created_at="2026-07-12T00:15:00")
    run = service.import_checkins(
        user_id, "checkins.csv", checkin_csv(without_embedded_offset, correct)
    )
    assert (run.status, run.inserted_count) == ("completed", 2)
    with SessionLocal() as session:
        stored = session.scalar(select(Checkin).filter_by(external_id="check-1"))
        assert stored.occurred_at_utc.isoformat() == "2026-07-12T00:13:00"
        assert stored.original_offset_minutes == 2
        original_id = stored.id

    chart = "/api/v1/analytics/checkins"
    days = dict(start="2026-07-11", end="2026-07-12", timezone="UTC", granularity="day")
    response = client.get(chart, params=days)
    assert response.status_code == 200
    assert [bucket["new_discoveries"] for bucket in response.json()["buckets"]] == [0, 2]

    payload = checkin_csv(source, correct)
    repaired = service.import_checkins(user_id, "corrected.csv", payload)
    assert (repaired.inserted_count, repaired.updated_count, repaired.unchanged_count) == (0, 1, 1)
    repeated = service.import_checkins(user_id, "corrected.csv", payload)
    assert (repeated.inserted_count, repeated.updated_count, repeated.unchanged_count) == (0, 0, 2)
    with SessionLocal() as session:
        stored = session.get(Checkin, original_id)
        assert stored.occurred_at_utc.isoformat() == "2026-07-11T22:15:00"
        assert stored.original_offset_minutes == 120
        assert session.query(Checkin).count() == 2
        beer_id = stored.beer_id
    response = client.get(chart, params=days)
    assert response.status_code == 200
    buckets = response.json()["buckets"]
    assert [bucket["new_discoveries"] for bucket in buckets] == [1, 1]
    assert [bucket["total_checkins"] for bucket in buckets] == [1, 1]

    path = "/api/v1/explore/checkins"
    utc = "2026-07-11T22:15:00+00:00"
    for zone, day, weekday, hour in (
        ("Europe/Amsterdam", "2026-07-12", 6, 0),
        ("UTC", "2026-07-11", 5, 22),
        ("America/New_York", "2026-07-11", 5, 18),
    ):
        params = dict(
            timezone=zone, start=day, end=day, weekday=weekday, hour=hour, beer_id=beer_id
        )
        response = client.get(path, params=params)
        assert response.status_code == 200
        (item,) = response.json()["items"]
        assert item["id"] == original_id
        assert item["occurred_at_utc"] == utc
        response = client.get(path, params=dict(params, view="beers"))
        assert response.status_code == 200
        (beer,) = response.json()["items"]
        assert beer["first_checked_in_at"] == beer["last_checked_in_at"] == utc
        for field, wrong in (("hour", (hour + 1) % 24), ("weekday", (weekday + 1) % 7)):
            response = client.get(path, params=dict(params, **{field: wrong}))
            assert response.status_code == 200
            assert response.json()["items"] == []


def test_invalid_checkin_import_does_not_partially_persist_and_is_audited(client):
    service = ImportService()
    service.import_checkins(local_user_id(), "valid.csv", checkin_csv(row("check-1", "beer-1")))
    invalid = service.import_checkins(
        local_user_id(),
        "invalid.csv",
        checkin_csv(row("check-2", "beer-2"), row("check-2", "beer-3")),
    )
    assert invalid.status == "failed"
    with SessionLocal() as session:
        assert session.query(Checkin).count() == 1
        stored = session.get(ImportRun, invalid.id)
        assert stored.status == "failed"
        assert stored.rejected_count == 1
        assert session.query(ImportError).filter_by(import_run_id=invalid.id).count() == 1


def test_high_precision_coordinates_reimport_idempotently_after_normalization(client):
    service = ImportService()
    original = row("1609954662", "beer-fish")
    original.update(
        {
            "venue_name": "Fish!",
            "venue_city": "London",
            "venue_country": "United Kingdom",
            "venue_lat": "51.5058",
            "venue_lng": "-0.0902322",
        }
    )
    first = service.import_checkins(local_user_id(), "checkins.csv", checkin_csv(original))
    normalized_reimport = dict(original, venue_lng="-0.0902320")
    second = service.import_checkins(
        local_user_id(), "checkins.csv", checkin_csv(normalized_reimport)
    )
    assert first.status == second.status == "completed"
    assert (first.inserted_count, second.updated_count, second.unchanged_count) == (1, 0, 1)
    with SessionLocal() as session:
        assert session.query(Checkin).count() == 1
        assert session.query(Venue).count() == 1
        venue = session.query(Venue).one()
        assert str(venue.longitude) == "-0.090232"


def test_genuinely_out_of_range_coordinate_fails_without_partial_persistence(client):
    service = ImportService()
    existing = row("check-existing", "beer-existing")
    valid = row("check-valid", "beer-valid")
    valid.update({"venue_name": "Pub", "venue_lat": "51.5", "venue_lng": "-0.1"})
    invalid = row("check-invalid", "beer-invalid")
    invalid.update({"venue_name": "Pub", "venue_lat": "91", "venue_lng": "0"})
    service.import_checkins(local_user_id(), "existing.csv", checkin_csv(existing))
    failed = service.import_checkins(local_user_id(), "invalid.csv", checkin_csv(valid, invalid))
    assert failed.status == "failed"
    assert "venue_lat is outside the allowed range" in failed.error_summary
    with SessionLocal() as session:
        assert [item.external_id for item in session.scalars(select(Checkin)).all()] == [
            "check-existing"
        ]
        assert session.query(Venue).count() == 0
        error = session.scalar(select(ImportError).where(ImportError.import_run_id == failed.id))
        assert (error.row_number, error.field) == (3, "venue_lat")
