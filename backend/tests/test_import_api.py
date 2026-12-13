from datetime import UTC, datetime

import pytest

from backend.app.db import SessionLocal
from backend.app.models import User
from backend.app.services import import_service
from backend.app.services.import_service import ImportService
from backend.tests.test_inventory_snapshots import stash_csv, stash_row


def checkin_csv() -> bytes:
    return (
        b"beer_name,brewery_name,created_at,checkin_id,bid,brewery_id\n"
        b"Pilsner,Hop Works,2026-09-29T20:00:00-07:00,check-1,bid-1,brew-1\n"
    )


def upload(client, path: str, content: bytes, **data):
    return client.post(
        path,
        files={"file": ("export.csv", content, "text/csv")},
        data=data,
    )


def test_checkin_upload_and_import_history(client):
    response = upload(client, "/api/v1/imports/checkins", checkin_csv())
    assert response.status_code == 200
    assert response.json()["status"] == "completed"
    assert response.json()["inserted_count"] == 1

    history = client.get("/api/v1/imports")
    assert history.status_code == 200
    assert history.json()[0]["filename"] == "export.csv"
    detail = client.get(f"/api/v1/imports/{history.json()[0]['id']}")
    assert detail.status_code == 200
    assert detail.json()["errors"] == []


def test_inventory_requires_explicit_replacement_confirmation(client):
    content = stash_csv(stash_row("item-1"))
    unconfirmed = upload(client, "/api/v1/imports/inventory", content)
    assert unconfirmed.status_code == 409
    assert unconfirmed.json()["error_code"] == "confirmation_required"

    confirmed = upload(client, "/api/v1/imports/inventory", content, confirm_replacement="true")
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "completed"


def test_unsupported_schema_returns_structured_error(client):
    response = upload(client, "/api/v1/imports/checkins", b"foo,bar\n1,2\n")
    assert response.status_code == 415
    body = response.json()
    assert body["status"] == "failed"
    assert body["error_code"] == "unsupported_schema"


def test_upload_size_limit_is_enforced(client, monkeypatch):
    from backend.app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "max_upload_bytes", 10)
    response = upload(client, "/api/v1/imports/checkins", b"01234567890")
    assert response.status_code == 413


@pytest.mark.parametrize(
    ("exported_at", "timezone", "message"),
    [
        ("2026-02-29T12:00", "UTC", "day is out of range"),
        ("2026-09-30", "UTC", "valid ISO-8601"),
        ("2026-09-30T12:00+01:99", "", "valid ISO-8601"),
        ("2026-09-30T12:00", "", "timezone"),
        ("2026-09-30T12:00", "Mars/Olympus", "valid IANA timezone"),
        ("2026-03-29T02:30", "Europe/Amsterdam", "does not exist"),
        ("2026-10-25T02:30", "Europe/Amsterdam", "ambiguous"),
    ],
)
def test_checkin_export_time_validation(client, exported_at, timezone, message):
    response = upload(
        client,
        "/api/v1/imports/checkins",
        checkin_csv(),
        source_exported_at=exported_at,
        source_timezone=timezone,
    )
    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert client.get("/api/v1/imports").json() == []


def test_checkin_freshness_uses_only_successful_account_checkin_imports(client, monkeypatch):
    now = datetime(2026, 12, 13, 12, tzinfo=UTC)
    monkeypatch.setattr(import_service, "now_utc", lambda: now)
    pathname = "/api/v1/imports/checkins"
    trends = "/api/v1/analytics/drinking-trends?start=2026-09-30&end=2026-09-30"

    def freshness():
        response = client.get(trends)
        assert response.status_code == 200
        return response.json()["checkin_freshness"]

    blank = {
        "export_generated_at": None,
        "latest_imported_at": None,
        "undated_export_upper_bound": None,
        "latest_checkin_at": None,
    }
    assert freshness() == blank
    with SessionLocal() as session:
        other = User(username="freshness-other")
        session.add(other)
        session.commit()
        other_id = other.id
    assert (
        ImportService()
        .import_checkins(other_id, "other.csv", checkin_csv(), datetime(2026, 12, 11, tzinfo=UTC))
        .status
        == "completed"
    )
    assert (
        upload(
            client,
            "/api/v1/imports/inventory",
            stash_csv(stash_row("item-fresh")),
            confirm_replacement="true",
            source_exported_at="2026-12-12T10:00:00Z",
        ).status_code
        == 200
    )
    assert freshness() == blank

    legacy = upload(client, pathname, checkin_csv()).json()
    assert legacy["source_exported_at"] is None
    assert freshness() == {
        **blank,
        "latest_imported_at": "2026-12-13T12:00:00Z",
        "undated_export_upper_bound": "2026-12-13T12:00:00Z",
        "latest_checkin_at": "2026-09-30T03:00:00Z",
    }

    first = upload(
        client,
        pathname,
        checkin_csv(),
        source_exported_at="2026-12-07T18:00",
        source_timezone="Europe/Amsterdam",
    )
    assert first.status_code == 200
    assert first.json()["source_exported_at"] == "2026-12-07T17:00:00Z"
    assert first.json()["inserted_count"] == 0
    assert first.json()["unchanged_count"] == 1

    later_checkin = checkin_csv().replace(b"check-1", b"check-2").replace(b"09-29", b"10-01")
    later_payload = checkin_csv() + later_checkin.splitlines(keepends=True)[1]
    newest = upload(
        client,
        pathname,
        later_payload,
        source_exported_at="2026-12-08T17:00:00Z",
    )
    assert newest.status_code == 200
    assert newest.json()["inserted_count"] == 1
    older = upload(
        client,
        pathname,
        checkin_csv(),
        source_exported_at="2026-10-25T02:30+01:00",
    )
    assert older.status_code == 200
    assert older.json()["source_exported_at"] == "2026-10-25T01:30:00Z"
    assert older.json()["unchanged_count"] == 1

    now = datetime(2026, 12, 14, 12, tzinfo=UTC)
    for timestamp, message in [
        ("2026-12-15T12:00Z", "later than import time"),
        ("2026-09-30T02:59Z", "contains a check-in later"),
    ]:
        failed = upload(client, pathname, checkin_csv(), source_exported_at=timestamp)
        assert failed.status_code == 422
        assert failed.json()["error_code"] == "invalid_export_time"
        assert message in failed.json()["error_summary"]
        assert failed.json()["source_exported_at"] is None

    def fail_reconciliation(*_):
        raise RuntimeError("simulated reconciliation failure")

    from backend.app.services import inventory_snapshots

    monkeypatch.setattr(inventory_snapshots, "reconcile_inventory_matches", fail_reconciliation)
    failed = upload(
        client,
        pathname,
        later_checkin.replace(b"check-2", b"check-3"),
        source_exported_at="2026-12-14T11:00Z",
    )
    assert failed.status_code == 500
    assert failed.json()["source_exported_at"] is None

    assert freshness() == {
        "export_generated_at": "2026-12-08T17:00:00Z",
        "latest_imported_at": "2026-12-13T12:00:00Z",
        "undated_export_upper_bound": "2026-12-13T12:00:00Z",
        "latest_checkin_at": "2026-10-02T03:00:00Z",
    }
    rows = client.get("/api/v1/imports").json()
    assert next(run for run in rows if run["id"] == legacy["id"])["source_exported_at"] is None

    from sqlalchemy import func, select

    from backend.app.models import Checkin

    with SessionLocal() as session:
        assert (
            session.scalar(
                select(func.count()).select_from(Checkin).where(Checkin.user_id != other_id)
            )
            == 2
        )
