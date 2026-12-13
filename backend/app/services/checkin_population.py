"""Shared predicates for exact, account-scoped check-in populations."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Integer, cast, func, or_, select, tuple_
from sqlalchemy.orm import aliased

from ..models import Beer, Brewery, Checkin, Venue
from ..schemas.checkin_explorer import CheckinScope


def utc_boundary(day: date, tz: ZoneInfo) -> datetime:
    return datetime.combine(day, time.min, tzinfo=tz).astimezone(UTC).replace(tzinfo=None)


def local_bucket(timestamp, timezone: str):
    return func.checkin_local_bucket(timestamp, timezone)


def local_weekday(day):
    return (cast(func.strftime("%w", day), Integer) + 6) % 7


def discovery_order(checkin):
    return checkin.occurred_at_utc, checkin.id


def discovery_rank():
    return func.row_number().over(
        partition_by=(Checkin.user_id, Checkin.beer_id), order_by=discovery_order(Checkin)
    )


def literal_search(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def imported_text(column):
    return func.nullif(func.trim(column), "")


def checkin_population(user_id: int, scope: CheckinScope):
    query = select(Checkin.id, Checkin.beer_id, Checkin.occurred_at_utc, Checkin.rating).where(
        Checkin.user_id == user_id
    )

    if scope.search or scope.brewery_country or scope.brewery_country_missing:
        query = query.join(Beer, Beer.id == Checkin.beer_id).outerjoin(
            Brewery, Brewery.id == Beer.brewery_id
        )
    elif (
        scope.brewery_id is not None
        or scope.brewery_missing
        or scope.style_id is not None
        or scope.style_missing
        or scope.abv_missing
        or scope.abv_min is not None
        or scope.abv_max is not None
    ):
        query = query.join(Beer, Beer.id == Checkin.beer_id)
    if scope.venue_country or scope.venue_country_state:
        query = query.outerjoin(Venue, Venue.id == Checkin.venue_id)
    if scope.search:
        pattern = f"%{literal_search(scope.search)}%"
        query = query.where(
            or_(Beer.name.ilike(pattern, escape="\\"), Brewery.name.ilike(pattern, escape="\\"))
        )

    tz = ZoneInfo(scope.timezone)
    if scope.start:
        query = query.where(Checkin.occurred_at_utc >= utc_boundary(scope.start, tz))
    if scope.end:
        query = query.where(
            Checkin.occurred_at_utc < utc_boundary(scope.end + timedelta(days=1), tz)
        )
    if scope.start_at:
        query = query.where(
            Checkin.occurred_at_utc >= scope.start_at.astimezone(UTC).replace(tzinfo=None)
        )
    if scope.end_before:
        query = query.where(
            Checkin.occurred_at_utc < scope.end_before.astimezone(UTC).replace(tzinfo=None)
        )

    for column, value, missing in (
        (Checkin.beer_id, scope.beer_id, False),
        (Beer.brewery_id, scope.brewery_id, scope.brewery_missing),
        (Beer.style_id, scope.style_id, scope.style_missing),
        (imported_text(Checkin.serving_type), scope.serving_type, scope.serving_missing),
        (imported_text(Brewery.country), scope.brewery_country, scope.brewery_country_missing),
        (imported_text(Venue.country), scope.venue_country, scope.venue_country_state == "unknown"),
    ):
        if missing:
            query = query.where(column.is_(None))
        elif value is not None:
            query = query.where(column == value)

    if scope.venue_country_state is not None:
        query = query.where(
            Checkin.venue_id.is_(None)
            if scope.venue_country_state == "no_venue"
            else Checkin.venue_id.is_not(None)
        )
    for column, low, high, exclude_low, exclude_high, missing in (
        (
            Checkin.rating,
            scope.rating_min,
            scope.rating_max,
            scope.rating_min_exclusive,
            scope.rating_max_exclusive,
            scope.unrated,
        ),
        (
            Beer.abv,
            scope.abv_min,
            scope.abv_max,
            scope.abv_min_exclusive,
            scope.abv_max_exclusive,
            scope.abv_missing,
        ),
    ):
        if missing:
            query = query.where(column.is_(None))
        if low is not None:
            query = query.where(column > low if exclude_low else column >= low)
        if high is not None:
            query = query.where(column < high if exclude_high else column <= high)

    if scope.weekday is not None or scope.hour is not None:
        bucket = local_bucket(Checkin.occurred_at_utc, scope.timezone)
        if scope.weekday is not None:
            query = query.where(local_weekday(func.substr(bucket, 1, 10)) == scope.weekday)
        if scope.hour is not None:
            query = query.where(cast(func.substr(bucket, 12, 2), Integer) == scope.hour)

    if scope.activity != "all":
        previous = aliased(Checkin, name="previous_checkin")
        has_previous = (
            select(1)
            .where(
                previous.user_id == Checkin.user_id,
                previous.beer_id == Checkin.beer_id,
                tuple_(*discovery_order(previous)) < tuple_(*discovery_order(Checkin)),
            )
            .correlate(Checkin)
            .exists()
        )
        query = query.where(~has_previous if scope.activity == "discoveries" else has_previous)
    return query
