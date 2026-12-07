"""Store quantity-aware inventory location allocations."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.orm import Session

from backend.app.services.location_resolution import LocationResolver

revision = "013_inventory_allocations"
down_revision = "012_import_metric_snaps"
branch_labels = None
depends_on = None

inventory = sa.table(
    "inventory_items",
    sa.column("id"),
    sa.column("user_id"),
    sa.column("location_id"),
    sa.column("quantity"),
    sa.column("notes"),
    sa.column("location_assignment_kind"),
    sa.column("location_resolution_status"),
    sa.column("location_resolution_source"),
    sa.column("location_resolution_detail"),
)
allocations = sa.table(
    "inventory_allocations",
    sa.column("inventory_item_id"),
    sa.column("user_id"),
    sa.column("location_id"),
    sa.column("quantity"),
)


def _connection():
    if op.get_context().as_sql:
        raise RuntimeError("Inventory rematching requires an online SQLite migration.")
    connection = op.get_bind()
    if not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
    return connection


def upgrade():
    connection = _connection()
    # Read legacy assignments before rebuilding the inventory table.
    connection.exec_driver_sql("""
        CREATE TEMP TABLE legacy_inventory_locations AS
        SELECT i.id, i.user_id, i.location_id, i.quantity
        FROM inventory_items i
        JOIN locations l ON l.id = i.location_id AND l.user_id = i.user_id
        WHERE i.location_assignment_kind = 'explicit'
          AND i.location_resolution_status <> 'ambiguous'
          AND i.quantity > 0
    """)
    op.drop_index("ix_inventory_items_user_source_location", table_name="inventory_items")
    with op.batch_alter_table(
        "inventory_items", table_args=(sa.CheckConstraint("quantity >= 0"),)
    ) as batch:
        batch.drop_column("location_id")
        batch.create_unique_constraint("uq_inventory_items_id_user", ["id", "user_id"])
        batch.add_column(
            sa.Column("allocation_revision", sa.String(32), nullable=False, server_default="")
        )

    op.create_table(
        "inventory_allocations",
        sa.Column("inventory_item_id", sa.Integer(), primary_key=True),
        sa.Column("location_id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["inventory_item_id", "user_id"],
            ["inventory_items.id", "inventory_items.user_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["location_id", "user_id"],
            ["locations.id", "locations.user_id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("typeof(quantity) = 'integer' AND quantity > 0"),
    )
    op.create_index(
        "ix_inventory_allocations_location_id", "inventory_allocations", ["location_id"]
    )
    connection.exec_driver_sql("""
        INSERT INTO inventory_allocations (inventory_item_id, user_id, location_id, quantity)
        SELECT id, user_id, location_id, quantity FROM legacy_inventory_locations
    """)
    connection.exec_driver_sql("""
        UPDATE inventory_items SET location_assignment_kind = 'automatic'
        WHERE location_assignment_kind = 'explicit'
          AND id NOT IN (SELECT id FROM legacy_inventory_locations)
    """)
    connection.exec_driver_sql("""
        UPDATE inventory_items
        SET location_resolution_status = 'resolved', location_resolution_source = 'manual',
            location_resolution_detail = 'Locations assigned manually.'
        WHERE id IN (SELECT id FROM legacy_inventory_locations)
    """)
    connection.exec_driver_sql("DROP TABLE legacy_inventory_locations")
    connection.exec_driver_sql(
        "UPDATE inventory_items SET allocation_revision = lower(hex(randomblob(16)))"
    )

    automatic = inventory.c.location_assignment_kind == "automatic"
    user_ids = connection.scalars(sa.select(inventory.c.user_id).where(automatic).distinct()).all()
    for user_id in user_ids:
        with Session(bind=connection) as session:
            resolver = LocationResolver(session, user_id)
        rows = connection.execute(
            sa.select(inventory.c.id, inventory.c.quantity, inventory.c.notes).where(
                inventory.c.user_id == user_id, automatic
            )
        )
        for batch in rows.partitions(500):
            changes = []
            inserts = []
            for item_id, quantity, notes in batch:
                result = resolver.allocate(notes, quantity)
                changes.append(
                    dict(
                        item_id=item_id,
                        status=result.status,
                        source=result.source,
                        detail=result.detail,
                    )
                )
                inserts.extend(
                    dict(
                        inventory_item_id=item_id,
                        user_id=user_id,
                        location_id=location_id,
                        quantity=units,
                    )
                    for location_id, units in result.quantities.items()
                )
            connection.execute(
                inventory.update()
                .where(inventory.c.id == sa.bindparam("item_id"))
                .values(
                    location_resolution_status=sa.bindparam("status"),
                    location_resolution_source=sa.bindparam("source"),
                    location_resolution_detail=sa.bindparam("detail"),
                ),
                changes,
            )
            if inserts:
                connection.execute(allocations.insert(), inserts)

    if connection.exec_driver_sql("PRAGMA foreign_key_check(inventory_allocations)").first():
        raise RuntimeError("Inventory backfill would create invalid allocation references.")


def downgrade():
    connection = _connection()
    incompatible = connection.exec_driver_sql("""
        SELECT i.id FROM inventory_items i
        LEFT JOIN inventory_allocations a ON a.inventory_item_id = i.id
        GROUP BY i.id
        HAVING count(a.location_id) > 1
            OR (count(a.location_id) = 1 AND sum(a.quantity) <> i.quantity)
            OR (i.location_assignment_kind = 'explicit' AND count(a.location_id) = 0)
        LIMIT 1
    """).first()
    if incompatible:
        raise RuntimeError(
            "Inventory contains multi-location, partial or empty manual allocations. "
            "Restore a pre-upgrade backup or explicitly resolve those entries before downgrading."
        )
    connection.exec_driver_sql("""
        CREATE TEMP TABLE downgrade_inventory_locations AS
        SELECT inventory_item_id, location_id FROM inventory_allocations
    """)
    op.drop_table("inventory_allocations")
    with op.batch_alter_table(
        "inventory_items", table_args=(sa.CheckConstraint("quantity >= 0"),)
    ) as batch:
        batch.drop_constraint("uq_inventory_items_id_user", type_="unique")
        batch.drop_column("allocation_revision")
        batch.add_column(sa.Column("location_id", sa.Integer()))
        batch.create_foreign_key(
            "fk_inventory_items_location_user",
            "locations",
            ["location_id", "user_id"],
            ["id", "user_id"],
        )
    connection.exec_driver_sql("""
        UPDATE inventory_items
        SET location_id = (
            SELECT location_id FROM downgrade_inventory_locations WHERE inventory_item_id = inventory_items.id
        )
    """)
    connection.exec_driver_sql("DROP TABLE downgrade_inventory_locations")
    op.create_index(
        "ix_inventory_items_user_source_location",
        "inventory_items",
        ["user_id", "inventory_source_id", "location_id"],
    )
