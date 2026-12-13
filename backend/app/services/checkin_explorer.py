from math import ceil

from sqlalchemy import Integer, String, cast, func, select
from sqlalchemy.orm import Session

from ..db import begin_sqlite_transaction
from ..models import Beer, BeerStyle, Brewery, Checkin, Venue
from ..schemas.checkin_explorer import (
    CheckinBeer,
    CheckinExplorerQuery,
    CheckinExplorerSummary,
    CheckinScope,
    CheckinTextOptions,
    PopulationBeers,
    PopulationCheckin,
    PopulationCheckins,
    TextOption,
)
from ..schemas.explore import ExploreBeerResponse, ExploreEntity
from .checkin_population import checkin_population, imported_text, literal_search
from .explore import _location, _untappd_url


def _rating_sum(column):
    return func.sum(cast(func.round(column * 100), Integer))


def _average(total, rated):
    return total / (100 * rated) if rated else None


def _sort(sort, *, newest, oldest, rating, identity, beer=False):
    if sort == "oldest":
        return oldest.asc(), identity.asc()
    if sort in {"rating_asc", "rating_desc"}:
        direction = rating.asc() if sort == "rating_asc" else rating.desc()
        return (
            rating.is_(None),
            direction,
            newest.desc(),
            identity.asc() if beer else identity.desc(),
        )
    return newest.desc(), identity.asc() if beer else identity.desc()


def _entity(row):
    return ExploreEntity(id=row.id, name=row.name) if row is not None else None


class CheckinExplorer:
    def __init__(self, session: Session):
        self.session = session

    def summary(self, user_id: int, scope: CheckinScope) -> CheckinExplorerSummary:
        return self._summary(checkin_population(user_id, scope).subquery())

    def _summary(self, population) -> CheckinExplorerSummary:
        total, beers, rated, rating_sum = self.session.execute(
            select(
                func.count(),
                func.count(func.distinct(population.c.beer_id)),
                func.count(population.c.rating),
                _rating_sum(population.c.rating),
            ).select_from(population)
        ).one()
        return CheckinExplorerSummary(
            total_checkins=total,
            distinct_beers=beers,
            rated_checkins=rated,
            average_rating=_average(rating_sum, rated),
        )

    def results(
        self, user_id: int, query: CheckinExplorerQuery
    ) -> PopulationCheckins | PopulationBeers:
        begin_sqlite_transaction(self.session)
        population = checkin_population(user_id, query).subquery("checkin_population")
        summary = self._summary(population)
        count = summary.distinct_beers if query.view == "beers" else summary.total_checkins
        pages = ceil(count / query.page_size)
        page = min(query.page, pages or 1)
        offset = (page - 1) * query.page_size
        pagination = dict(
            summary=summary, total=count, total_pages=pages, page=page, page_size=query.page_size
        )
        if query.view == "beers":
            items = self._beers(population, query, offset) if count else []
            return PopulationBeers(items=items, **pagination)
        items = self._checkins(population, query, offset) if count else []
        return PopulationCheckins(items=items, **pagination)

    def _checkins(self, population, query, offset):
        def order(rows):
            return _sort(
                query.sort,
                newest=rows.occurred_at_utc,
                oldest=rows.occurred_at_utc,
                rating=rows.rating,
                identity=rows.id,
            )

        page = (
            select(population)
            .order_by(*order(population.c))
            .limit(query.page_size)
            .offset(offset)
            .subquery("checkin_page")
        )
        rows = self.session.execute(
            select(
                page,
                Checkin.comment,
                Checkin.serving_type,
                Checkin.purchase_venue,
                Checkin.photo_url,
                Checkin.source_system,
                Checkin.external_id,
                Beer,
                Brewery,
                BeerStyle,
                Venue,
            )
            .select_from(page)
            .join(Checkin, Checkin.id == page.c.id)
            .join(Beer, Beer.id == page.c.beer_id)
            .outerjoin(Brewery, Brewery.id == Beer.brewery_id)
            .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
            .outerjoin(Venue, Venue.id == Checkin.venue_id)
            .order_by(*order(page.c))
        )
        return [
            PopulationCheckin(
                id=row.id,
                occurred_at_utc=row.occurred_at_utc,
                rating=row.rating,
                comment=row.comment,
                serving_type=row.serving_type,
                purchase_venue=row.purchase_venue,
                photo_url=row.photo_url,
                venue=_location(row.Venue),
                untappd_url=_untappd_url(row.source_system, row.external_id, "checkin"),
                beer=CheckinBeer(
                    id=row.Beer.id,
                    name=row.Beer.name,
                    abv=row.Beer.abv,
                    photo_url=row.Beer.photo_url,
                    brewery=_entity(row.Brewery),
                    style=_entity(row.BeerStyle),
                ),
            )
            for row in rows
        ]

    def _beers(self, population, query, offset):
        stats = (
            select(
                population.c.beer_id,
                func.count().label("checkins"),
                func.count(population.c.rating).label("rated"),
                _rating_sum(population.c.rating).label("rating_sum"),
                func.min(population.c.occurred_at_utc).label("first"),
                func.max(population.c.occurred_at_utc).label("last"),
            )
            .group_by(population.c.beer_id)
            .subquery("scoped_beer_stats")
        )

        def order(rows):
            rating = (cast(rows.rating_sum, String) + "/" + cast(rows.rated, String)).collate(
                "rating_fraction"
            )
            return _sort(
                query.sort,
                newest=rows.last,
                oldest=rows.first,
                rating=rating,
                identity=rows.beer_id,
                beer=True,
            )

        page = (
            select(stats)
            .order_by(*order(stats.c))
            .limit(query.page_size)
            .offset(offset)
            .subquery("matching_beer_page")
        )
        rows = self.session.execute(
            select(page, Beer, Brewery, BeerStyle)
            .join(Beer, Beer.id == page.c.beer_id)
            .outerjoin(Brewery, Brewery.id == Beer.brewery_id)
            .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
            .order_by(*order(page.c))
        )
        return [
            ExploreBeerResponse(
                id=row.Beer.id,
                name=row.Beer.name,
                brewery=_entity(row.Brewery),
                style=_entity(row.BeerStyle),
                abv=row.Beer.abv,
                ibu=row.Beer.ibu,
                photo_url=row.Beer.photo_url,
                checkin_count=row.checkins,
                rated_checkin_count=row.rated,
                personal_average_rating=_average(row.rating_sum, row.rated),
                first_checked_in_at=row.first,
                last_checked_in_at=row.last,
            )
            for row in rows
        ]

    def options(self, user_id: int, dimension: TextOption, search: str, offset: int, limit: int):
        column = imported_text(
            {
                "serving_type": Checkin.serving_type,
                "brewery_country": Brewery.country,
                "venue_country": Venue.country,
            }[dimension]
        )
        query = select(column).select_from(Checkin).where(Checkin.user_id == user_id)
        if dimension == "brewery_country":
            query = query.join(Beer, Beer.id == Checkin.beer_id).join(
                Brewery, Brewery.id == Beer.brewery_id
            )
        if dimension == "venue_country":
            query = query.join(Venue, Venue.id == Checkin.venue_id)
        query = query.where(column.is_not(None))
        if search.strip():
            query = query.where(column.ilike(f"%{literal_search(search.strip())}%", escape="\\"))
        rows = self.session.scalars(
            query.distinct().order_by(func.lower(column), column).offset(offset).limit(limit + 1)
        ).all()
        return CheckinTextOptions(items=rows[:limit], has_more=len(rows) > limit)
