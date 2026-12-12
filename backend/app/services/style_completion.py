"""Derive style completion from the account's authoritative check-in rows."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import begin_sqlite_transaction
from ..models import (
    Beer,
    BeerStyle,
    Brewery,
    Checkin,
    InventoryAllocation,
    InventoryItem,
    StyleCatalogueVersion,
)
from ..schemas.inventory import InventoryAllocationResponse
from ..schemas.style_completion import (
    CatalogueInfo,
    CompletedStyle,
    CompletionInventory,
    CompletionSummary,
    CompletionUnavailable,
    DashboardStyleCompletion,
    DiagnosticBeer,
    DiagnosticBeerPage,
    DiagnosticKind,
    FamilyCompletion,
    InventoryBeer,
    InventoryBeerPage,
    InventoryCounts,
    ObservationCounts,
    StyleCompletionDiagnostics,
    StyleCompletionListing,
    StyleCompletionSummary,
    StyleCompletionView,
    StyleDiagnostic,
)
from ..style_names import normalize_style_name
from .inventory import (
    InventoryService,
    authoritative_inventory_source_id,
    confirmed_inventory_items,
)
from .reference_styles import (
    ReferenceStyleResolver,
    StyleResolution,
    eligible_reference_style_names,
)


@dataclass
class StyleHistory:
    unique_beer_count: int = 0
    checkin_count: int = 0
    first_checked_in_at: datetime | None = None
    last_checked_in_at: datetime | None = None
    observed_style_ids: list[int] = field(default_factory=list)

    def add(self, style_id: int, beers: int, count: int, first: datetime, last: datetime):
        # A beer belongs to exactly one observed style. These beer sets are disjoint.
        self.unique_beer_count += beers
        self.checkin_count += count
        self.observed_style_ids.append(style_id)
        self.first_checked_in_at = min(self.first_checked_in_at or first, first)
        self.last_checked_in_at = max(self.last_checked_in_at or last, last)


@dataclass
class CompletionSnapshot:
    catalogue: CatalogueInfo
    styles: list[CompletedStyle]
    diagnostics: list[StyleDiagnostic]

    def totals(self) -> CompletionSummary:
        families: dict[str, FamilyCompletion] = {}
        for style in self.styles:
            if style.family not in families:
                families[style.family] = FamilyCompletion(
                    family=style.family, eligible=0, completed=0, missing=0
                )
            counts = families[style.family]
            counts.eligible += 1
            counts.completed += int(style.completed)
            counts.missing += int(not style.completed)
        completed = sum(family.completed for family in families.values())
        diagnostics: dict[DiagnosticKind, ObservationCounts] = {}
        for item in self.diagnostics:
            counts = diagnostics.setdefault(item.kind, ObservationCounts())
            counts.unique_beer_count += item.unique_beer_count
            counts.checkin_count += item.checkin_count
        eligible = len(self.styles)
        return CompletionSummary(
            eligible=eligible,
            completed=completed,
            missing=eligible - completed,
            percentage=round(100 * completed / eligible, 2),
            families=list(families.values()),
            diagnostics=diagnostics,
        )

    def summary(self) -> StyleCompletionSummary:
        return StyleCompletionSummary(catalogue=self.catalogue, **self.totals().model_dump())

    def view(self, inventory: CompletionInventory) -> StyleCompletionView:
        return StyleCompletionView(
            catalogue=self.catalogue,
            summary=self.totals(),
            styles=self.styles,
            diagnostics=self.diagnostics,
            inventory=inventory,
        )

    def listing(self) -> StyleCompletionListing:
        return StyleCompletionListing(catalogue=self.catalogue, styles=self.styles)

    def diagnostic_listing(self) -> StyleCompletionDiagnostics:
        return StyleCompletionDiagnostics(catalogue=self.catalogue, observations=self.diagnostics)


def _active_resolver(session: Session) -> ReferenceStyleResolver | None:
    begin_sqlite_transaction(session)
    resolver = ReferenceStyleResolver.load_active(session)
    if resolver and any(row.eligible for row in resolver.definitions.values()):
        return resolver
    return None


def _classify(
    resolver: ReferenceStyleResolver, name: str | None
) -> tuple[StyleResolution, DiagnosticKind | None]:
    # Observed BeerStyle has no verified external style identifier.
    match = resolver.resolve(name)
    definition = resolver.definitions.get(match.key) if match.key else None
    if definition and definition.eligible:
        return match, None
    if not (name and normalize_style_name(name)):
        return match, "missing_metadata"
    if match.method == "conflict":
        return match, "conflict"
    if definition is None:
        return match, "unmapped"
    if definition.status == "retired":
        return match, "retired"
    if definition.classification == "unknown":
        return match, "unclassified"
    return match, "excluded"


def _observations(
    session: Session, user_id: int, resolver: ReferenceStyleResolver, *, include_diagnostics: bool
) -> tuple[dict[str, StyleHistory], list[StyleDiagnostic]]:
    history: dict[str, StyleHistory] = defaultdict(StyleHistory)
    diagnostics = []
    observed = session.execute(
        select(
            BeerStyle.id,
            BeerStyle.name,
            func.count(func.distinct(Beer.id)),
            func.count(Checkin.id),
            func.min(Checkin.occurred_at_utc),
            func.max(Checkin.occurred_at_utc),
        )
        .select_from(Checkin)
        .join(Beer, Beer.id == Checkin.beer_id)
        .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
        .where(Checkin.user_id == user_id)
        .group_by(BeerStyle.id, BeerStyle.name)
        .order_by(BeerStyle.id)
    )
    for style_id, name, beers, count, first, last in observed:
        match, kind = _classify(resolver, name)
        if kind is None:
            history[match.key].add(
                style_id,
                beers,
                count,
                first.replace(tzinfo=UTC),
                last.replace(tzinfo=UTC),
            )
            continue
        if not include_diagnostics:
            continue
        diagnostics.append(
            StyleDiagnostic(
                kind=kind,
                diagnostic_id=f"{kind}:{style_id if style_id is not None else 'null'}",
                observed_style_id=style_id,
                observed_name=name,
                reference_keys=[match.key] if match.key else list(match.conflicting_keys),
                unique_beer_count=beers,
                checkin_count=count,
            )
        )
    return history, diagnostics


def _snapshot(
    session: Session, user_id: int, resolver: ReferenceStyleResolver
) -> CompletionSnapshot:
    history, diagnostics = _observations(session, user_id, resolver, include_diagnostics=True)
    diagnostics.sort(
        key=lambda row: (
            row.kind,
            normalize_style_name(row.observed_name or ""),
            row.observed_style_id or 0,
        )
    )

    styles = []
    for key, row in resolver.definitions.items():
        if row.eligible and row.family is not None:
            stats = history.get(key, StyleHistory())
            styles.append(
                CompletedStyle(
                    key=key,
                    name=row.name,
                    family=row.family,
                    category=row.category,
                    aliases=[alias.alias for alias in row.aliases],
                    completed=bool(stats.checkin_count),
                    unique_beer_count=stats.unique_beer_count,
                    checkin_count=stats.checkin_count,
                    first_checked_in_at=stats.first_checked_in_at,
                    last_checked_in_at=stats.last_checked_in_at,
                    observed_style_ids=stats.observed_style_ids,
                )
            )
    styles.sort(
        key=lambda row: (normalize_style_name(row.family), normalize_style_name(row.name), row.key)
    )
    return CompletionSnapshot(
        CatalogueInfo.model_validate(resolver.catalogue, from_attributes=True), styles, diagnostics
    )


def completion_snapshot(session: Session, user_id: int) -> CompletionSnapshot | None:
    resolver = _active_resolver(session)
    return _snapshot(session, user_id, resolver) if resolver else None


def _inventory_counts(
    session: Session, user_id: int, resolver: ReferenceStyleResolver, missing: set[str]
) -> CompletionInventory:
    source_id = authoritative_inventory_source_id(session, user_id)
    styles: dict[str, InventoryCounts] = {}
    if source_id is not None and missing:
        observed = session.execute(
            select(
                BeerStyle.name,
                func.count(func.distinct(InventoryItem.beer_id)),
                func.sum(InventoryItem.quantity),
            )
            .select_from(InventoryItem)
            .join(Beer, Beer.id == InventoryItem.beer_id)
            .join(BeerStyle, BeerStyle.id == Beer.style_id)
            .where(*confirmed_inventory_items(user_id, source_id))
            .group_by(BeerStyle.id)
        )
        for name, beers, units in observed:
            key = resolver.resolve(name).key
            if key in missing:
                # Each linked beer has exactly one observed style.
                counts = styles.setdefault(key, InventoryCounts())
                counts.unique_beer_count += beers
                counts.unit_count += units
    return CompletionInventory(
        status="known" if source_id is not None else "no_authoritative_source",
        source_id=source_id,
        represented_styles=len(styles),
        unique_beer_count=sum(counts.unique_beer_count for counts in styles.values()),
        unit_count=sum(counts.unit_count for counts in styles.values()),
        styles=styles,
    )


def completion_view(session: Session, user_id: int) -> StyleCompletionView | CompletionUnavailable:
    resolver = _active_resolver(session)
    if resolver is None:
        return CompletionUnavailable()
    snapshot = _snapshot(session, user_id, resolver)
    missing = {style.key for style in snapshot.styles if not style.completed}
    return snapshot.view(_inventory_counts(session, user_id, resolver, missing))


def dashboard_completion(
    session: Session, user_id: int, *, now: datetime | None = None
) -> DashboardStyleCompletion | None:
    resolver = _active_resolver(session)
    if resolver is None:
        return None
    completed, _ = _observations(session, user_id, resolver, include_diagnostics=False)
    eligible = {key for key, definition in resolver.definitions.items() if definition.eligible}
    missing = eligible.difference(completed)
    inventory = _inventory_counts(session, user_id, resolver, missing)
    zone = ZoneInfo("Europe/Amsterdam")
    year = (now or datetime.now(UTC)).astimezone(zone).year
    start = datetime(year, 1, 1, tzinfo=zone).astimezone(UTC)
    end = datetime(year + 1, 1, 1, tzinfo=zone).astimezone(UTC)
    return DashboardStyleCompletion(
        eligible=len(eligible),
        completed=len(completed),
        missing=len(missing),
        percentage=round(100 * len(completed) / len(eligible), 2),
        discovered_this_year=sum(
            start <= stats.first_checked_in_at < end for stats in completed.values()
        ),
        inventory_missing_styles=inventory.represented_styles
        if inventory.status == "known"
        else None,
    )


def _stale() -> HTTPException:
    return HTTPException(status_code=409, detail="Style completion data has changed")


def _detail_resolver(session: Session, checksum: str) -> ReferenceStyleResolver:
    resolver = _active_resolver(session)
    if resolver is None or resolver.catalogue.checksum != checksum:
        raise _stale()
    return resolver


def diagnostic_scope(
    session: Session,
    user_id: int,
    identity: str,
    *,
    catalogue_checksum: str | None = None,
):
    """Validate the observation against the active catalogue and account history."""
    kind, raw_id = identity.split(":")
    style_id = None if raw_id == "null" else int(raw_id)
    if style_id is not None and style_id > 9223372036854775807:
        raise HTTPException(status_code=422, detail="Invalid observed style ID")
    resolver = (
        _detail_resolver(session, catalogue_checksum)
        if catalogue_checksum
        else _active_resolver(session)
    )
    counts = session.execute(
        select(
            BeerStyle.name,
            func.count(func.distinct(Checkin.beer_id)).label("beers"),
            func.count(Checkin.id).label("checkins"),
        )
        .select_from(Checkin)
        .join(Beer, Beer.id == Checkin.beer_id)
        .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
        .where(Checkin.user_id == user_id, BeerStyle.id == style_id)
        .group_by(BeerStyle.id, BeerStyle.name)
    ).one_or_none()
    if resolver is None or counts is None or _classify(resolver, counts.name)[1] != kind:
        if catalogue_checksum:
            raise _stale()
        raise HTTPException(status_code=404, detail="Style diagnostic unavailable")
    return style_id, counts


def diagnostic_beers(
    session: Session, user_id: int, identity: str, checksum: str, page: int, page_size: int
) -> DiagnosticBeerPage:
    style_id, counts = diagnostic_scope(session, user_id, identity, catalogue_checksum=checksum)
    rows = session.execute(
        select(
            Beer.id,
            Beer.name,
            Brewery.name.label("brewery"),
            func.count(Checkin.id).label("checkins"),
            func.min(Checkin.occurred_at_utc).label("first"),
            func.max(Checkin.occurred_at_utc).label("last"),
        )
        .select_from(Checkin)
        .join(Beer, Beer.id == Checkin.beer_id)
        .outerjoin(Brewery, Brewery.id == Beer.brewery_id)
        .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
        .where(Checkin.user_id == user_id, BeerStyle.id == style_id)
        .group_by(Beer.id, Beer.name, Brewery.name)
        .order_by(func.lower(Beer.name), Beer.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return DiagnosticBeerPage(
        catalogue_checksum=checksum,
        page=page,
        page_size=page_size,
        total=counts.beers,
        checkin_count=counts.checkins,
        observed_name=counts.name,
        items=[
            DiagnosticBeer(
                id=row.id,
                name=row.name,
                brewery=row.brewery,
                observed_name=counts.name if normalize_style_name(counts.name or "") else None,
                checkin_count=row.checkins,
                first_checked_in_at=row.first.replace(tzinfo=UTC),
                last_checked_in_at=row.last.replace(tzinfo=UTC),
            )
            for row in rows
        ],
    )


def inventory_beers(
    session: Session, user_id: int, style_key: str, checksum: str, page: int, page_size: int
) -> InventoryBeerPage:
    begin_sqlite_transaction(session)
    active_checksum = session.scalar(
        select(StyleCatalogueVersion.checksum).where(StyleCatalogueVersion.active.is_(True))
    )
    if active_checksum != checksum:
        raise _stale()
    names = eligible_reference_style_names(session, style_key)
    source_id = authoritative_inventory_source_id(session, user_id)
    if names is None or source_id is None:
        raise _stale()
    style_scope = func.normalize_style_name(BeerStyle.name).in_(names)
    if (
        session.scalar(
            select(Checkin.id)
            .join(Beer, Beer.id == Checkin.beer_id)
            .join(BeerStyle, BeerStyle.id == Beer.style_id)
            .where(Checkin.user_id == user_id, style_scope)
            .limit(1)
        )
        is not None
    ):
        raise _stale()
    items = (
        select(
            InventoryItem.id,
            InventoryItem.beer_id,
            InventoryItem.quantity,
            Beer.name,
            Beer.brewery_id,
        )
        .join(Beer, Beer.id == InventoryItem.beer_id)
        .join(BeerStyle, BeerStyle.id == Beer.style_id)
        .where(*confirmed_inventory_items(user_id, source_id), style_scope)
        .cte("confirmed_items")
    )
    total, units = session.execute(
        select(
            func.count(func.distinct(items.c.beer_id)), func.coalesce(func.sum(items.c.quantity), 0)
        )
    ).one()
    rows = session.execute(
        select(
            items.c.beer_id,
            items.c.name,
            Brewery.name.label("brewery"),
            func.sum(items.c.quantity).label("units"),
        )
        .select_from(items)
        .outerjoin(Brewery, Brewery.id == items.c.brewery_id)
        .group_by(items.c.beer_id, items.c.name, Brewery.name)
        .order_by(func.lower(items.c.name), items.c.beer_id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    allocations = defaultdict(list)
    if rows:
        locations = InventoryService(session).location_paths(user_id)
        for beer_id, location_id, quantity in session.execute(
            select(
                items.c.beer_id,
                InventoryAllocation.location_id,
                func.sum(InventoryAllocation.quantity),
            )
            .select_from(items)
            .join(InventoryAllocation, InventoryAllocation.inventory_item_id == items.c.id)
            .where(
                InventoryAllocation.user_id == user_id,
                items.c.beer_id.in_([r.beer_id for r in rows]),
            )
            .group_by(items.c.beer_id, InventoryAllocation.location_id)
        ):
            allocations[beer_id].append(
                InventoryAllocationResponse(location=locations[location_id], quantity=quantity)
            )
    return InventoryBeerPage(
        catalogue_checksum=checksum,
        page=page,
        page_size=page_size,
        total=total,
        source_id=source_id,
        unit_count=units,
        items=[
            InventoryBeer(
                id=row.beer_id,
                name=row.name,
                brewery=row.brewery,
                unit_count=row.units,
                allocations=sorted(
                    allocations[row.beer_id],
                    key=lambda a: (a.location.path.casefold(), a.location.id),
                ),
                unallocated_units=row.units - sum(a.quantity for a in allocations[row.beer_id]),
            )
            for row in rows
        ],
    )
