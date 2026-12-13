"""Reporting-period populations over observed brewery and style identities."""

from datetime import timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, true

from ..models import Beer, Checkin
from ..schemas.analytics import EntityDiscoverySummary
from ..schemas.reporting_period import EntityDiscovery
from .checkin_population import utc_boundary


def encountered_entities(user_id, identity, start_utc, end_utc):
    timestamp = Checkin.occurred_at_utc
    # Group check-ins by beer before joining its metadata. The account/beer/time
    # index covers this pass, and each beer contributes one row to entity grouping.
    beers = (
        select(
            Checkin.beer_id,
            func.min(timestamp).label("first_seen"),
            func.max(timestamp).label("last_seen"),
        )
        .where(Checkin.user_id == user_id)
        .group_by(Checkin.beer_id)
    )
    # Future check-ins cannot affect the first timestamp for an encountered entity.
    # Retain earlier check-ins in the grouping for lifetime-first classification.
    if end_utc is not None:
        beers = beers.where(timestamp < end_utc)
    activity = beers.subquery()
    query = (
        select(identity.label("id"), func.min(activity.c.first_seen).label("first_seen"))
        .select_from(activity)
        .join(Beer, Beer.id == activity.c.beer_id)
        .where(identity.is_not(None))
        .group_by(identity)
    )
    if start_utc is not None:
        query = query.having(func.max(activity.c.last_seen) >= start_utc)
    return query.subquery()


def first_in_period(first_seen, start_utc):
    return true() if start_utc is None else first_seen >= start_utc


def entity_discovery_summary(session, user_id, identity, start_utc, end_utc):
    population = encountered_entities(user_id, identity, start_utc, end_utc)
    distinct, new = session.execute(
        select(
            func.count(),
            func.count().filter(first_in_period(population.c.first_seen, start_utc)),
        ).select_from(population)
    ).one()
    return EntityDiscoverySummary(distinct=distinct, new=new, previously_discovered=distinct - new)


def matching_entity_ids(
    user_id: int,
    identity,
    start,
    end,
    timezone: str,
    discovery: EntityDiscovery,
):
    zone = ZoneInfo(timezone)
    start_utc = utc_boundary(start, zone) if start else None
    end_utc = utc_boundary(end + timedelta(days=1), zone) if end else None
    population = encountered_entities(user_id, identity, start_utc, end_utc)
    query = select(population.c.id)
    if discovery != "all":
        new = first_in_period(population.c.first_seen, start_utc)
        query = query.where(new if discovery == "new" else ~new)
    return query
