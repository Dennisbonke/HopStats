"""Add revisioned style reference data without changing observed data."""

import sqlalchemy as sa
from alembic import op

revision = "014_style_catalogue"
down_revision = "013_inventory_allocations"
branch_labels = None
depends_on = None


def _begin_ddl_transaction():
    if not op.get_context().as_sql:
        connection = op.get_bind()
        if not connection.connection.driver_connection.in_transaction:
            connection.exec_driver_sql("BEGIN IMMEDIATE")


def upgrade():
    _begin_ddl_transaction()
    op.create_table(
        "style_catalogue_versions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("version", sa.String, nullable=False, unique=True),
        sa.Column("schema_version", sa.Integer, nullable=False),
        sa.Column("source_name", sa.String, nullable=False),
        sa.Column("source_url", sa.Text),
        sa.Column("source_provenance", sa.Text),
        sa.Column("verified_at", sa.Date, nullable=False),
        sa.Column("installed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("checksum", sa.String(64), nullable=False),
        sa.Column("active", sa.Boolean, nullable=False),
    )
    op.create_index(
        "uq_style_catalogue_active",
        "style_catalogue_versions",
        ["active"],
        unique=True,
        sqlite_where=sa.text("active = 1"),
    )
    op.create_table(
        "reference_styles",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("key", sa.String, nullable=False, unique=True),
        sa.Column("external_id", sa.String, unique=True),
    )
    op.create_table(
        "reference_style_revisions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "catalogue_id", sa.Integer, sa.ForeignKey("style_catalogue_versions.id"), nullable=False
        ),
        sa.Column("style_id", sa.Integer, sa.ForeignKey("reference_styles.id"), nullable=False),
        sa.Column("external_id", sa.String),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("normalized_name", sa.String, nullable=False),
        sa.Column("family", sa.String),
        sa.Column("category", sa.String, nullable=False),
        sa.Column("classification", sa.String, nullable=False),
        sa.Column("eligible", sa.Boolean, nullable=False),
        sa.Column("status", sa.String, nullable=False),
        sa.Column("eligibility_evidence", sa.Text),
        sa.UniqueConstraint("catalogue_id", "style_id"),
        sa.UniqueConstraint("catalogue_id", "normalized_name"),
    )
    op.create_table(
        "reference_style_aliases",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "revision_id", sa.Integer, sa.ForeignKey("reference_style_revisions.id"), nullable=False
        ),
        sa.Column("alias", sa.String, nullable=False),
        sa.Column("normalized_alias", sa.String, nullable=False),
        sa.UniqueConstraint("revision_id", "normalized_alias"),
    )


def downgrade():
    _begin_ddl_transaction()
    op.drop_table("reference_style_aliases")
    op.drop_table("reference_style_revisions")
    op.drop_table("reference_styles")
    op.drop_index("uq_style_catalogue_active", table_name="style_catalogue_versions")
    op.drop_table("style_catalogue_versions")
