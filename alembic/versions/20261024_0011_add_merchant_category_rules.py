"""Persist user-defined checking merchant categories.

Revision ID: 20261024_0011
Revises: 20261023_0010
Create Date: 2026-10-24
"""

from alembic import op
import sqlalchemy as sa


revision = "20261024_0011"
down_revision = "20261023_0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "merchant_category_rules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("merchant_key", sa.String(length=240), nullable=False),
        sa.Column("category", sa.String(length=80), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "owner_id", "account_id", "merchant_key", name="uq_merchant_category_rule"
        ),
    )
    op.create_index(
        "ix_merchant_category_rules_owner_id", "merchant_category_rules", ["owner_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_merchant_category_rules_owner_id", table_name="merchant_category_rules")
    op.drop_table("merchant_category_rules")
