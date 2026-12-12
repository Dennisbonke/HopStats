import json
from math import ceil
from typing import Any
from uuid import uuid4

from sqlalchemy import Select, String, asc, desc, func, literal, or_, select, update
from sqlalchemy.orm import Session, selectinload

from ..models import (
    Beer,
    BeerStyle,
    Brewery,
    InventoryAllocation,
    InventoryItem,
    InventorySource,
    Location,
)
from ..schemas.inventory import (
    AllocationInput,
    InventoryAllocationResponse,
    InventoryItemResponse,
    InventoryListResponse,
    InventoryStyleGroupCount,
    InventoryStyleResponse,
    LocationPathResponse,
)
from .inventory_allocations import (
    allocated_quantity,
    apply_allocations,
    begin_inventory_transaction,
    manual_resolution,
)
from .location_resolution import LocationResolver


def authoritative_inventory_source_id(session: Session, user_id: int) -> int | None:
    return session.scalar(
        select(InventorySource.id)
        .where(InventorySource.user_id == user_id, InventorySource.is_authoritative.is_(True))
        .order_by(InventorySource.created_at.desc(), InventorySource.id.desc())
        .limit(1)
    )


def confirmed_inventory_items(user_id: int, source_id: int):
    return (
        InventoryItem.user_id == user_id,
        InventoryItem.inventory_source_id == source_id,
        InventoryItem.quantity > 0,
        InventoryItem.match_status.in_(("external_id", "exact")),
    )


class InventoryLocationNotFound(ValueError):
    pass


class InventoryFilterError(ValueError):
    pass


class InventoryItemNotFound(ValueError):
    pass


class StaleAllocationRevision(ValueError):
    pass


SORT_COLUMNS = {
    "beer_name": Beer.name,
    "brewery": Brewery.name,
    "style": BeerStyle.name,
    "abv": Beer.abv,
    "quantity": InventoryItem.quantity,
    "best_before": InventoryItem.best_before,
    "match_status": InventoryItem.match_status,
    "location": Location.name,
    "imported": InventoryItem.imported_at,
}


class InventoryService:
    """SQL-backed, record-level inventory browsing for one authenticated user."""

    def __init__(self, session: Session):
        self.session = session

    def list_inventory(
        self,
        user_id: int,
        *,
        search: str | None = None,
        location_id: int | None = None,
        include_descendants: bool = True,
        unresolved: bool = False,
        match_status: str | None = None,
        style_id: int | None = None,
        page: int = 1,
        page_size: int = 25,
        sort: str = "beer_name_asc",
        group_by: str | None = None,
    ) -> InventoryListResponse:
        if group_by not in {None, "style"}:
            raise InventoryFilterError("unsupported inventory grouping")
        if location_id is not None and unresolved:
            raise InventoryFilterError("location_id and unresolved cannot be combined")

        begin_inventory_transaction(self.session)
        source_id = self._source_id(user_id)
        query = self._base_query(user_id, source_id)
        scoped_quantity = None
        if location_id is not None:
            scope = self._location_scope(user_id, location_id, include_descendants)
            scoped = (
                select(
                    InventoryAllocation.inventory_item_id,
                    func.sum(InventoryAllocation.quantity).label("quantity"),
                )
                .where(InventoryAllocation.location_id.in_(scope))
                .group_by(InventoryAllocation.inventory_item_id)
                .subquery()
            )
            query = query.join(scoped, scoped.c.inventory_item_id == InventoryItem.id)
            scoped_quantity = scoped.c.quantity
        query = self._apply_filters(
            query,
            search=search,
            unresolved=unresolved,
            match_status=match_status,
            style_id=style_id,
        )
        total = self.session.scalar(select(func.count()).select_from(query.subquery())) or 0
        orderings = self._sort(sort, user_id=user_id, scoped_quantity=scoped_quantity)
        style_groups: list[InventoryStyleGroupCount] = []
        if group_by == "style":
            filtered = (
                query.with_only_columns(
                    Beer.style_id.label("style_id"),
                    BeerStyle.name.label("style_name"),
                    maintain_column_froms=True,
                )
                .order_by(None)
                .subquery()
            )
            group_rows = self.session.execute(
                select(filtered.c.style_id, filtered.c.style_name, func.count())
                .group_by(filtered.c.style_id, filtered.c.style_name)
                .order_by(
                    filtered.c.style_id.is_(None),
                    func.lower(filtered.c.style_name),
                    filtered.c.style_id,
                )
            ).all()
            style_groups = [
                InventoryStyleGroupCount(
                    style_id=row.style_id,
                    style_name=row.style_name or "Unknown style",
                    total=int(row[2]),
                )
                for row in group_rows
            ]
            orderings = [
                BeerStyle.id.is_(None),
                asc(func.lower(BeerStyle.name)),
                asc(BeerStyle.id),
                *orderings,
            ]
        query = query.add_columns(scoped_quantity if scoped_quantity is not None else literal(None))
        query = query.options(selectinload(InventoryItem.allocations)).order_by(*orderings)
        rows_query = query.offset((page - 1) * page_size).limit(page_size)
        rows = self.session.execute(rows_query).all()
        locations = self.location_paths(user_id)
        items = [self._response(row, locations, include_metadata=False) for row in rows]
        return InventoryListResponse(
            items=items,
            page=page,
            page_size=page_size,
            total=int(total),
            total_pages=ceil(total / page_size) if total else 0,
            style_groups=style_groups,
        )

    def get_inventory(self, user_id: int, item_id: int) -> InventoryItemResponse | None:
        begin_inventory_transaction(self.session)
        source_id = self._source_id(user_id)
        if source_id is None:
            return None
        row = self.session.execute(
            self._base_query(user_id, source_id)
            .add_columns(literal(None))
            .options(selectinload(InventoryItem.allocations))
            .where(InventoryItem.id == item_id)
        ).first()
        if row is None:
            return None
        return self._response(row, self.location_paths(user_id), include_metadata=True)

    def update_allocations(
        self,
        user_id: int,
        item_id: int,
        revision: str,
        allocations: list[AllocationInput] | None,
    ) -> InventoryItemResponse:
        # A compare-and-swap also acquires SQLite's write lock before reading
        # locations or allocations, so imports cannot interleave with replacement.
        claimed = self.session.scalar(
            update(InventoryItem)
            .where(
                InventoryItem.id == item_id,
                InventoryItem.user_id == user_id,
                InventoryItem.inventory_source_id == self._source_query(user_id).scalar_subquery(),
                InventoryItem.allocation_revision == revision,
            )
            .values(allocation_revision=uuid4().hex)
            .returning(InventoryItem.id)
        )
        if claimed is None:
            if self.get_inventory(user_id, item_id) is None:
                raise InventoryItemNotFound("inventory item not found")
            raise StaleAllocationRevision("This inventory entry changed. Reload it before editing.")
        item = self.session.get(
            InventoryItem, item_id, options=[selectinload(InventoryItem.allocations)]
        )
        resolver = LocationResolver(self.session, user_id)
        if allocations is None:
            result = resolver.allocate(item.notes, item.quantity)
        else:
            quantities = {row.location_id: row.quantity for row in allocations}
            if len(quantities) != len(allocations):
                raise InventoryFilterError("Choose each location only once.")
            if quantities.keys() - resolver.by_id.keys():
                raise InventoryFilterError("Choose existing storage locations for this account.")
            if sum(quantities.values()) > item.quantity:
                raise InventoryFilterError("Allocated quantity exceeds the imported quantity.")
            result = manual_resolution(item.quantity, quantities)
        apply_allocations(item, result, manual=allocations is not None)
        self.session.flush()
        return self.get_inventory(user_id, item_id)

    def styles(self, user_id: int) -> list[InventoryStyleResponse]:
        source_id = self._source_id(user_id)
        if source_id is None:
            return []
        rows = self.session.execute(
            select(BeerStyle.id, BeerStyle.name)
            .join(Beer, Beer.style_id == BeerStyle.id)
            .join(InventoryItem, InventoryItem.beer_id == Beer.id)
            .where(
                InventoryItem.user_id == user_id,
                InventoryItem.inventory_source_id == source_id,
            )
            .distinct()
            .order_by(asc(BeerStyle.name), asc(BeerStyle.id))
        ).all()
        return [InventoryStyleResponse(id=row.id, name=row.name) for row in rows]

    @staticmethod
    def _source_query(user_id: int):
        return (
            select(InventorySource.id)
            .where(
                InventorySource.user_id == user_id,
                InventorySource.is_authoritative.is_(True),
            )
            .order_by(InventorySource.created_at.desc(), InventorySource.id.desc())
            .limit(1)
        )

    def _source_id(self, user_id: int) -> int | None:
        return self.session.scalar(self._source_query(user_id))

    def _base_query(self, user_id: int, source_id: int | None) -> Select[Any]:
        query = (
            select(InventoryItem, Beer, Brewery, BeerStyle, InventorySource)
            .join(Beer, Beer.id == InventoryItem.beer_id)
            .outerjoin(Brewery, Brewery.id == Beer.brewery_id)
            .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
            .join(InventorySource, InventorySource.id == InventoryItem.inventory_source_id)
            .where(
                InventoryItem.user_id == user_id,
                InventorySource.user_id == user_id,
                InventorySource.is_authoritative.is_(True),
            )
        )
        if source_id is not None:
            query = query.where(InventoryItem.inventory_source_id == source_id)
        else:
            query = query.where(False)
        return query

    def _apply_filters(
        self,
        query: Select[Any],
        *,
        search: str | None,
        unresolved: bool,
        match_status: str | None,
        style_id: int | None,
    ) -> Select[Any]:
        if search and search.strip():
            value = _literal_search(search.strip())
            query = query.where(
                or_(
                    Beer.name.ilike(f"%{value}%", escape="\\"),
                    Brewery.name.ilike(f"%{value}%", escape="\\"),
                    InventoryItem.notes.ilike(f"%{value}%", escape="\\"),
                )
            )
        if unresolved:
            query = query.where(
                or_(
                    InventoryItem.quantity > allocated_quantity(),
                    InventoryItem.location_resolution_status.in_(("unresolved", "ambiguous")),
                )
            )
        if match_status:
            query = query.where(InventoryItem.match_status == match_status)
        if style_id is not None:
            query = query.where(Beer.style_id == style_id)
        return query

    def _location_scope(self, user_id: int, location_id: int, include_descendants: bool):
        location = select(Location.id).where(
            Location.id == location_id, Location.user_id == user_id
        )
        if self.session.scalar(location) is None:
            raise InventoryLocationNotFound("location not found")
        if not include_descendants:
            return location
        tree = location.cte("inventory_location_tree", recursive=True)
        tree = tree.union(
            select(Location.id)
            .join(tree, Location.parent_id == tree.c.id)
            .where(Location.user_id == user_id)
        )
        return select(tree.c.id)

    def _sort(self, sort: str, *, user_id: int, scoped_quantity):
        if sort.startswith("-"):
            descending = True
            key = sort[1:]
        elif sort.endswith("_desc"):
            descending = True
            key = sort[:-5]
        elif sort.endswith("_asc"):
            descending = False
            key = sort[:-4]
        else:
            descending = False
            key = sort
        if key not in SORT_COLUMNS:
            raise InventoryFilterError("unsupported inventory sort")
        column = (
            scoped_quantity
            if key == "quantity" and scoped_quantity is not None
            else SORT_COLUMNS[key]
        )
        primary = desc(column) if descending else asc(column)
        if key in {"abv", "best_before", "brewery", "style", "location", "quantity", "imported"}:
            primary = primary.nulls_last()
        if key in {"brewery", "style", "location", "beer_name", "match_status"}:
            primary = desc(func.lower(column)) if descending else asc(func.lower(column))
            if key in {"brewery", "style", "location"}:
                primary = primary.nulls_last()
        if key == "location":
            # Build the displayed hierarchy in SQL without loading all locations in Python.
            paths = (
                select(
                    Location.id.label("id"),
                    Location.parent_id.label("parent_id"),
                    Location.name.cast(String).label("path"),
                )
                .where(
                    Location.user_id == user_id,
                    Location.parent_id.is_(None),
                )
                .cte("inventory_location_paths", recursive=True)
            )
            child = Location.__table__.alias("child_location")
            paths = paths.union_all(
                select(
                    child.c.id,
                    child.c.parent_id,
                    paths.c.path + literal(" → ") + child.c.name,
                )
                .join(paths, child.c.parent_id == paths.c.id)
                .where(child.c.user_id == user_id)
            )
            path_expression = (
                select(func.min(func.lower(paths.c.path)))
                .select_from(InventoryAllocation)
                .join(paths, paths.c.id == InventoryAllocation.location_id)
                .where(InventoryAllocation.inventory_item_id == InventoryItem.id)
                .correlate(InventoryItem)
                .scalar_subquery()
            )
            ordered_path = desc(path_expression) if descending else asc(path_expression)
            primary = ordered_path.nulls_last()
        return [primary, asc(func.lower(Beer.name)), asc(InventoryItem.id)]

    def location_paths(self, user_id: int) -> dict[int, LocationPathResponse]:
        locations = self.session.scalars(select(Location).where(Location.user_id == user_id)).all()
        by_id = {location.id: location for location in locations}
        paths: dict[int, LocationPathResponse] = {}

        def build(location: Location, visiting: set[int] | None = None) -> str:
            if location.id in paths:
                return paths[location.id].path
            visiting = visiting or set()
            if location.id in visiting:
                return location.name
            visiting.add(location.id)
            if location.parent_id is None or location.parent_id not in by_id:
                path = location.name
            else:
                path = f"{build(by_id[location.parent_id], visiting)} → {location.name}"
            paths[location.id] = LocationPathResponse(id=location.id, name=location.name, path=path)
            return path

        for location in locations:
            build(location)
        return paths

    def _response(
        self,
        row: tuple[Any, ...],
        locations: dict[int, LocationPathResponse],
        *,
        include_metadata: bool,
    ) -> InventoryItemResponse:
        item, beer, brewery, style, source, scoped_quantity = row
        allocations = sorted(
            (
                InventoryAllocationResponse(
                    location=locations[row.location_id], quantity=row.quantity
                )
                for row in item.allocations
            ),
            key=lambda row: (row.location.path.casefold(), row.location.id),
        )
        allocated = sum(row.quantity for row in allocations)
        metadata = None
        if include_metadata and item.source_payload_json:
            try:
                decoded = json.loads(item.source_payload_json)
                if isinstance(decoded, dict):
                    metadata = decoded
            except (TypeError, ValueError):
                metadata = None
        return InventoryItemResponse(
            id=item.id,
            source_item_id=item.source_item_id,
            source_system=source.source_system,
            source_name=source.name,
            beer_id=beer.id,
            beer_name=beer.name,
            brewery_name=brewery.name if brewery else None,
            style_id=style.id if style else None,
            style_name=style.name if style else None,
            abv=beer.abv,
            ibu=beer.ibu,
            photo_url=item.photo_url or beer.photo_url,
            quantity=item.quantity,
            container=item.container,
            notes=item.notes,
            purchase_date=item.purchase_date,
            bottled_date=item.bottled_date,
            best_before=item.best_before,
            raw_best_before=item.raw_best_before,
            best_before_suspicious=item.best_before_suspicious,
            purchase_location=item.purchase_location,
            purchase_price=item.purchase_price,
            created_at_source=item.created_at_source,
            imported_at=item.imported_at,
            location=allocations[0].location if len(allocations) == 1 else None,
            allocations=allocations,
            allocated_quantity=allocated,
            unallocated_quantity=item.quantity - allocated,
            location_filtered_quantity=scoped_quantity,
            allocation_method="manual"
            if item.location_assignment_kind == "explicit"
            else "automatic",
            allocation_revision=item.allocation_revision,
            location_resolution_status=getattr(item, "location_resolution_status", "unresolved"),
            location_resolution_source=getattr(item, "location_resolution_source", None),
            location_resolution_detail=getattr(item, "location_resolution_detail", None),
            match_status=item.match_status,
            matched_checkin_beer_id=item.matched_checkin_beer_id,
            source_metadata=metadata,
        )


def _literal_search(value: str) -> str:
    """Escape LIKE syntax so the public search field remains literal text."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
