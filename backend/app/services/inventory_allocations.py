from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import InventoryAllocation, InventoryItem
from .location_resolution import AllocationResolution, allocation_status


def begin_inventory_transaction(session: Session, *, write: bool = False) -> None:
    # sqlite3's legacy transaction mode does not start a transaction for SELECT.
    # Fetch related rows from one snapshot or acquire the write lock before reading.
    connection = session.connection()
    if not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")


def allocated_quantity():
    return (
        select(func.coalesce(func.sum(InventoryAllocation.quantity), 0))
        .where(InventoryAllocation.inventory_item_id == InventoryItem.id)
        .correlate(InventoryItem)
        .scalar_subquery()
    )


def manual_resolution(total: int, quantities: dict[int, int]) -> AllocationResolution:
    return AllocationResolution(
        quantities,
        allocation_status(total, sum(quantities.values())),
        "manual",
        "Locations assigned manually.",
    )


def apply_allocations(
    item: InventoryItem, result: AllocationResolution, *, manual: bool = False
) -> bool:
    current = {allocation.location_id: allocation for allocation in item.allocations}
    kind = "explicit" if manual else "automatic"
    if (
        {key: allocation.quantity for key, allocation in current.items()} == result.quantities
        and item.location_assignment_kind == kind
        and item.location_resolution_status == result.status
        and item.location_resolution_source == result.source
        and item.location_resolution_detail == result.detail
    ):
        return False

    for location_id, allocation in current.items():
        if location_id in result.quantities:
            allocation.quantity = result.quantities[location_id]
        else:
            item.allocations.remove(allocation)
    item.allocations.extend(
        InventoryAllocation(location_id=location_id, quantity=quantity)
        for location_id, quantity in result.quantities.items()
        if location_id not in current
    )
    item.location_assignment_kind = kind
    item.location_resolution_status = result.status
    item.location_resolution_source = result.source
    item.location_resolution_detail = result.detail
    item.allocation_revision = uuid4().hex
    return True
