"""Record where a visit came from (a ?ref= tag or the referring site's name)."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261130_0032"
down_revision: str | None = "20261120_0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column("analytics_events", sa.Column("source", sa.String(length=80), nullable=True))
    op.create_index("ix_analytics_events_source", "analytics_events", ["source"])


def downgrade() -> None:
    op.drop_index("ix_analytics_events_source", table_name="analytics_events")
    op.drop_column("analytics_events", "source")
