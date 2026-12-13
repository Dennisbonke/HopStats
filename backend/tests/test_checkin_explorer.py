from datetime import datetime
from decimal import Decimal

import pytest
from sqlalchemy import event, select

from backend.app import db
from backend.app.models import Beer, BeerStyle, Brewery, Checkin, User, Venue

PREFIX = "/api/v1/explore/checkins"


@pytest.fixture
def population(client):
    with db.SessionLocal.begin() as session:
        local = session.scalar(select(User.id).where(User.username == "local"))
        other = User(username="other checkin account")
        brewery = Brewery(name="Haven Brewery", country="Netherlands", source_system="test")
        private_brewery = Brewery(
            name="Private Brewery", country="Private Country", source_system="test"
        )
        style = BeerStyle(name="Test Stout")
        venue = Venue(name="Tap Room", country="Belgium", source_system="test")
        unknown_venue = Venue(name="Unknown Country Pub", source_system="test")
        private_venue = Venue(
            name="Private Venue", country="Private Venue Country", source_system="test"
        )
        session.add_all(
            [other, brewery, private_brewery, style, venue, unknown_venue, private_venue]
        )
        session.flush()
        beer = Beer(
            name="Midnight Stout",
            style_id=style.id,
            brewery_id=brewery.id,
            abv=0,
            photo_url="https://example.test/beer.png",
        )
        second = Beer(name="Apricot", brewery_id=brewery.id, abv=Decimal("4.25"))
        missing = Beer(name="Missing metadata")
        private = Beer(name="Private", brewery_id=private_brewery.id, abv=10)
        session.add_all([beer, second, missing, private])
        session.flush()

        def add(key, identity, moment, rating=None, *, user=local, place=None, serving=None):
            row = Checkin(
                user_id=user,
                beer_id=identity.id,
                occurred_at_utc=datetime.fromisoformat(moment),
                source_system="untappd",
                external_id=str(key),
                rating=rating,
                venue_id=place.id if place else None,
                serving_type=serving,
                purchase_venue="Bottle shop" if key == 11 else None,
                comment="Text from import" if key == 11 else None,
                photo_url="https://example.test/checkin.png" if key == 11 else None,
            )
            session.add(row)
            session.flush()
            return row.id

        november = add(10, beer, "2025-11-15T12:00:00", 5)
        zero = add(11, beer, "2025-11-30T23:00:00", 0, place=venue, serving="Bottle")
        late = add(12, beer, "2025-12-15T10:00:00", 4, place=unknown_venue, serving="Draft")
        january = add(13, beer, "2025-12-31T23:00:00", 5)
        discovery = add(14, second, "2025-12-15T10:00:00", 2, place=venue, serving="Draft")
        repeated = add(15, second, "2025-12-15T10:00:00")
        bare = add(16, missing, "2025-12-31T22:59:59")
        add(17, beer, "2025-01-01T12:00:00", user=other.id)
        add(
            18,
            private,
            "2025-12-15T10:00:00",
            5,
            user=other.id,
            place=private_venue,
            serving="Private Serving",
        )
        return {
            "user": local,
            "beer": beer.id,
            "second": second.id,
            "missing": missing.id,
            "private": private.id,
            "brewery": brewery.id,
            "style": style.id,
            "november": november,
            "zero": zero,
            "late": late,
            "january": january,
            "discovery": discovery,
            "repeated": repeated,
            "bare": bare,
        }


def results(client, **params):
    response = client.get(PREFIX, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def ids(data):
    return [row["id"] for row in data["items"]]


def test_unfiltered_listing_and_stable_individual_sorting(client, population):
    p = population
    data = results(client)
    assert ids(data) == [
        p[key] for key in ("january", "bare", "repeated", "discovery", "late", "zero", "november")
    ]
    assert data["summary"] == {
        "total_checkins": 7,
        "distinct_beers": 3,
        "rated_checkins": 5,
        "average_rating": 3.2,
    }
    assert ids(results(client, sort="oldest", page_size=2, page=2)) == [p["late"], p["discovery"]]
    asc = ids(results(client, sort="rating_asc"))
    desc = ids(results(client, sort="rating_desc"))
    assert asc == [
        p[key] for key in ("zero", "discovery", "late", "january", "november", "bare", "repeated")
    ]
    assert desc == [
        p[key] for key in ("january", "november", "late", "discovery", "zero", "bare", "repeated")
    ]
    assert results(client, page=100, page_size=2)["page"] == 4
    first = data["items"][-2]
    assert first["rating"] == first["beer"]["abv"] == 0
    assert first["beer"]["style"] == {"id": p["style"], "name": "Test Stout"}
    assert first["venue"]["country"] == "Belgium"
    assert first["purchase_venue"] == "Bottle shop"
    assert first["comment"] == "Text from import"
    assert first["photo_url"] == "https://example.test/checkin.png"
    assert first["untappd_url"] == "https://untappd.com/c/11"
    assert first["occurred_at_utc"].endswith("+00:00")


def test_filters_and_missing_values(client, population):
    p = population
    assert set(ids(results(client, search="haven"))) == {
        p[key] for key in ("november", "zero", "late", "january", "discovery", "repeated")
    }
    assert results(client, search="%")["summary"]["total_checkins"] == 0
    assert set(ids(results(client, beer_id=p["beer"]))) == {
        p[key] for key in ("november", "zero", "late", "january")
    }
    assert results(client, brewery_id=p["brewery"])["summary"]["total_checkins"] == 6
    assert results(client, style_id=p["style"])["summary"]["total_checkins"] == 4
    assert ids(
        results(
            client,
            venue_country="Belgium",
            serving_type="Bottle",
            brewery_country="Netherlands",
            rating_min=0,
            rating_max=0,
            abv_min=0,
            abv_max=0,
        )
    ) == [p["zero"]]
    assert ids(results(client, serving_type="Draft")) == [p["discovery"], p["late"]]
    assert ids(results(client, venue_country_state="unknown")) == [p["late"]]
    assert set(ids(results(client, venue_country_state="no_venue"))) == {
        p[key] for key in ("november", "january", "repeated", "bare")
    }
    for flag in ("abv_missing", "brewery_missing", "brewery_country_missing"):
        assert ids(results(client, **{flag: True})) == [p["bare"]]
    assert set(ids(results(client, style_missing=True))) == {
        p["bare"],
        p["discovery"],
        p["repeated"],
    }
    assert ids(results(client, unrated=True)) == [p["bare"], p["repeated"]]
    assert results(client, unrated=True)["summary"]["average_rating"] is None
    assert p["bare"] in ids(results(client, serving_missing=True))
    assert ids(
        results(
            client, rating_min=0, rating_min_exclusive=True, rating_max=4, rating_max_exclusive=True
        )
    ) == [p["discovery"]]
    assert set(ids(results(client, abv_min=0, abv_min_exclusive=True, abv_max="4.25"))) == {
        p["discovery"],
        p["repeated"],
    }
    assert results(client, abv_max="4.25", abv_max_exclusive=True)["summary"]["total_checkins"] == 4


def test_identical_scopes_and_lifetime_discovery_order(client, population):
    p = population
    december = {"start": "2025-12-01", "end": "2025-12-31"}
    checkins = results(client, **december)
    beers = results(client, **december, view="beers", sort="rating_desc")
    assert (
        beers["summary"]
        == checkins["summary"]
        == {
            "total_checkins": 5,
            "distinct_beers": 3,
            "rated_checkins": 3,
            "average_rating": 2,
        }
    )
    assert len(beers["items"]) == 3
    stout = next(item for item in beers["items"] if item["id"] == p["beer"])
    assert stout["checkin_count"] == stout["rated_checkin_count"] == 2
    assert stout["personal_average_rating"] == 2
    assert stout["first_checked_in_at"].startswith("2025-11-30T23:00")
    assert stout["last_checked_in_at"].startswith("2025-12-15T10:00")
    lifetime = client.get(f"/api/v1/explore/beers/{p['beer']}").json()
    assert lifetime["checkin_count"] == 4 and lifetime["personal_average_rating"] == 3.5
    assert ids(results(client, **december, activity="discoveries")) == [p["bare"], p["discovery"]]
    assert ids(results(client, **december, activity="repeats")) == [
        p["repeated"],
        p["late"],
        p["zero"],
    ]
    assert ids(results(client, **december, activity="discoveries", rating_min=4)) == []
    assert results(client, **december, activity="repeats", view="beers")["total"] == 2

    chart = client.get(
        "/api/v1/analytics/checkins",
        params=december
        | {
            "granularity": "month",
            "timezone": "Europe/Amsterdam",
        },
    ).json()["buckets"][0]
    assert chart["total_checkins"] == checkins["total"]
    assert chart["new_discoveries"] == 2 and chart["repeat_checkins"] == 3
    assert chart["cumulative_checkins"] == results(client, end=december["end"])["total"]
    assert (
        chart["cumulative_discoveries"]
        == results(client, end=december["end"], activity="discoveries")["total"]
    )


def test_account_isolation_empty_results_and_options(client, population):
    assert results(client, beer_id=population["private"], page=99) == {
        "items": [],
        "view": "checkins",
        "page": 1,
        "page_size": 25,
        "total": 0,
        "total_pages": 0,
        "summary": {
            "total_checkins": 0,
            "distinct_beers": 0,
            "rated_checkins": 0,
            "average_rating": None,
        },
    }
    assert results(client, beer_id=population["private"], view="beers")["items"] == []
    opts = "/api/v1/explore/filter-options/beers"
    assert client.get(opts, params={"selected_id": population["private"]}).json()["items"] == []
    beers = client.get(opts, params={"limit": 1, "offset": 1}).json()
    assert beers["items"] == [{"id": population["beer"], "name": "Midnight Stout"}]
    assert beers["has_more"] is True
    for dimension, expected in {
        "serving_type": ["Bottle", "Draft"],
        "brewery_country": ["Netherlands"],
        "venue_country": ["Belgium"],
    }.items():
        url = f"/api/v1/explore/checkin-options/{dimension}"
        assert client.get(url).json() == {"items": expected, "has_more": False}
        assert client.get(url, params={"search": "Belg", "limit": 1}).json()["items"] == (
            ["Belgium"] if dimension == "venue_country" else []
        )
    client.cookies.clear()
    for path in (PREFIX, opts, "/api/v1/explore/checkin-options/serving_type"):
        assert client.get(path).status_code == 401


@pytest.mark.parametrize(
    "params",
    [
        {"rating_min": "0.001"},
        {"rating_max": 5.01},
        {"rating_min": 2, "rating_max": 1},
        {"rating_min": 0, "unrated": True},
        {"rating_max_exclusive": True},
        {"abv_min": 0, "abv_max": 0, "abv_min_exclusive": True},
        {"abv_max": 10, "abv_missing": True},
        {"start": "2024-02-30"},
        {"end": "9999-12-31"},
        {"start": "2024-10-28", "end": "2024-10-27"},
        {"start": "1700000000"},
        {"start_at": "2024-10-27T01:00:00"},
        {"start_at": "2024-02-29T00:00:00Z", "end": "2024-02-29"},
        {"timezone": "Wrong/Location"},
        {"beer_id": 0},
        {"brewery_id": 1, "brewery_missing": True},
        {"style_id": "1,2"},
        {"venue_country": "Belgium", "venue_country_state": "no_venue"},
        {"brewery_country": "Belgium", "brewery_missing": True},
        {"page_size": 101},
        {"page": 0},
        {"search": "x" * 201},
        {"unknown": "test"},
    ],
)
def test_invalid_filters(client, params):
    assert client.get(PREFIX, params=params).status_code == 422


def test_repeated_scalar_filter_is_rejected(client):
    assert client.get(PREFIX, params=[("beer_id", "1"), ("beer_id", "2")]).status_code == 422


def test_dst_leap_day_and_exact_utc_boundaries(client, population):
    p = population
    moments = [
        "2024-02-28T22:59:59",
        "2024-02-28T23:00:00",
        "2024-03-30T22:59:59",
        "2024-03-30T23:00:00",
        "2024-03-31T22:00:00",
        "2024-10-26T22:00:00",
        "2024-10-27T00:30:00",
        "2024-10-27T01:30:00",
        "2024-10-27T22:59:59",
        "2024-10-27T23:00:00",
    ]
    with db.SessionLocal.begin() as session:
        session.add_all(
            Checkin(
                user_id=p["user"],
                beer_id=p["beer"],
                source_system="test",
                external_id=str(index),
                occurred_at_utc=datetime.fromisoformat(moment),
            )
            for index, moment in enumerate(moments)
        )
    for day, expected in [("2024-02-29", 1), ("2024-03-31", 1), ("2024-10-27", 4)]:
        assert results(client, start=day, end=day)["total"] == expected
    exact = results(
        client, start_at="2024-10-27T02:00:00+02:00", end_before="2024-10-27T02:00:00+01:00"
    )
    assert exact["total"] == 1
    assert exact["items"][0]["occurred_at_utc"].startswith("2024-10-27T00:30")


@pytest.mark.parametrize("view", ["checkins", "beers"])
def test_summary_and_page_use_same_read_snapshot(client, population, view):
    inserted = False

    def write_during_page(_conn, _cursor, statement, _parameters, _context, _executemany):
        nonlocal inserted
        marker = "matching_beer_page" if view == "beers" else "checkin_page"
        if marker not in statement or inserted:
            return
        inserted = True
        with db.SessionLocal.begin() as writer:
            writer.add(
                Checkin(
                    beer_id=population["beer"],
                    user_id=population["user"],
                    source_system="test",
                    external_id="concurrent",
                    occurred_at_utc=datetime(2026, 2, 1),
                    rating=0,
                )
            )

    event.listen(db.engine, "before_cursor_execute", write_during_page)
    try:
        earlier = results(client, view=view, beer_id=population["beer"])
    finally:
        event.remove(db.engine, "before_cursor_execute", write_during_page)
    assert inserted
    assert earlier["summary"]["total_checkins"] == 4
    assert (earlier["items"][0]["checkin_count"] if view == "beers" else len(earlier["items"])) == 4
    assert results(client, view=view, beer_id=population["beer"])["summary"]["total_checkins"] == 5


def summary(client, **params):
    response = client.get(f"{PREFIX}/summary", params=params)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("endpoint", [PREFIX, f"{PREFIX}/summary"])
@pytest.mark.parametrize(
    "query", ["weekday=7", "weekday=-1", "hour=24", "hour=0.0", "hour=", "weekday=0&weekday=1"]
)
def test_invalid_recurring_filters(client, endpoint, query):
    assert client.get(f"{endpoint}?{query}").status_code == 422


def test_recurring_filters_and_summary(client, population):
    scope = {
        "start": "2025-12-01",
        "end": "2025-12-31",
        "weekday": 0,
        "hour": 11,
        "brewery_id": population["brewery"],
    }
    checkins = results(client, **scope, page_size=1, page=2)
    beers = results(client, **scope, view="beers")
    assert ids(checkins) == [population["discovery"]]
    assert checkins["total"] == 3 and beers["total"] == 2
    assert {row["name"]: row["checkin_count"] for row in beers["items"]} == {
        "Midnight Stout": 1,
        "Apricot": 2,
    }
    assert (
        summary(client, **scope)
        == checkins["summary"]
        == beers["summary"]
        == {
            "total_checkins": 3,
            "distinct_beers": 2,
            "rated_checkins": 2,
            "average_rating": 3,
        }
    )
    assert ids(results(client, **scope, activity="discoveries")) == [population["discovery"]]
    assert ids(results(client, **scope, activity="repeats", rating_min=4)) == [population["late"]]
    assert ids(results(client, weekday=0, hour=0)) == [population["zero"]]
    assert ids(results(client, hour=23)) == [population["bare"]]
    assert ids(results(client, weekday=6, hour=23, timezone="UTC")) == [population["zero"]]
    assert summary(client, weekday=6, hour=23)["distinct_beers"] == 0
    assert summary(client, **scope, unrated=True)["rated_checkins"] == 0
    assert summary(client, hour=0, beer_id=population["private"])["total_checkins"] == 0
    assert client.get(f"{PREFIX}/summary?weekday=2&timezone=Invalid/Timezone").status_code == 422
    assert client.get(f"{PREFIX}/summary?page=1").status_code == 422
    client.cookies.clear()
    assert client.get(f"{PREFIX}/summary").status_code == 401


@pytest.mark.parametrize("timezone", ["Europe/Amsterdam", "America/New_York"])
def test_temporal_chart_populations(client, population, timezone):
    # Amsterdam's repeated 02:00, one record on each side of the spring gap,
    # and a local date rollover. All share the same lifetime beer identity.
    moments = [
        "2025-03-29T23:59:59.999999",
        "2025-03-30T00:59:59.999999",
        "2025-03-30T01:00:00",
        "2025-10-25T22:00:00",
        "2025-10-26T00:30:00",
        "2025-10-26T01:30:00",
    ]
    with db.SessionLocal.begin() as session:
        session.add_all(
            Checkin(
                user_id=population["user"],
                beer_id=population["beer"],
                occurred_at_utc=datetime.fromisoformat(moment),
                source_system="test",
                external_id=f"dst-{index}",
            )
            for index, moment in enumerate(moments)
        )
    dates = {"start": "2025-10-26", "end": "2025-12-15", "timezone": timezone}
    chart = client.get("/api/v1/analytics/checkins", params={**dates, "granularity": "month"})
    assert chart.status_code == 200
    chart = chart.json()
    assert chart["cumulative_baseline_checkins"] > 0
    trends = client.get("/api/v1/analytics/drinking-trends", params=dates)
    assert trends.status_code == 200
    trends = trends.json()
    selected_weekday = 6 if timezone == "Europe/Amsterdam" else 0
    selected_hour = 2 if timezone == "Europe/Amsterdam" else 5
    weekday_row = trends["weekday"][selected_weekday]
    hourly_row = trends["hourly"][selected_hour]
    cell = trends["weekday_hour"][selected_weekday * 24 + selected_hour]
    assert weekday_row["days_in_period"] > 0
    for activity, metric, bucket_metric in (
        ("all", "total", "total_checkins"),
        ("discoveries", "discoveries", "new_discoveries"),
        ("repeats", "repeats", "repeat_checkins"),
    ):
        for bucket in [chart["buckets"][0], chart["buckets"][-1]]:
            assert (
                summary(
                    client,
                    start=bucket["start"],
                    end=bucket["end"],
                    timezone=timezone,
                    activity=activity,
                )["total_checkins"]
                == bucket[bucket_metric]
            )
            accumulated = {
                "all": bucket["cumulative_checkins"],
                "discoveries": bucket["cumulative_discoveries"],
                "repeats": bucket["cumulative_checkins"] - bucket["cumulative_discoveries"],
            }[activity]
            assert (
                summary(client, end=bucket["end"], timezone=timezone, activity=activity)[
                    "total_checkins"
                ]
                == accumulated
            )
        day = trends["daily"][0]
        assert (
            summary(
                client, start=day["date"], end=day["date"], timezone=timezone, activity=activity
            )["total_checkins"]
            == day[metric]
        )
        for row, predicates in [
            (weekday_row, {"weekday": selected_weekday}),
            (hourly_row, {"hour": selected_hour}),
            (cell, {"weekday": selected_weekday, "hour": selected_hour}),
        ]:
            assert (
                summary(client, **dates, **predicates, activity=activity)["total_checkins"]
                == row[metric]
            )
    for row in trends["weekday"]:
        assert summary(client, **dates, weekday=row["weekday"])["total_checkins"] == row["total"]

    if timezone == "Europe/Amsterdam":
        assert cell["total"] == 2
        spring = {"start": "2025-03-30", "end": "2025-03-30", "timezone": timezone}
        assert summary(client, **spring, weekday=6, hour=2)["total_checkins"] == 0
        assert summary(client, **spring, weekday=6, hour=1)["total_checkins"] == 1
        assert summary(client, **spring, weekday=6, hour=0)["total_checkins"] == 1
        assert summary(client, **spring, weekday=6, hour=3)["total_checkins"] == 1
        exact = {"start_at": "2025-03-30T00:59:59.999999Z", "end_before": "2025-03-30T01:00:00Z"}
        assert summary(client, **exact, weekday=6, hour=1)["total_checkins"] == 1
