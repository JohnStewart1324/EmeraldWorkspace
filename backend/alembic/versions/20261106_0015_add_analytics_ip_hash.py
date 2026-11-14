"""Store privacy-preserving visitor IP hashes for unique-IP analytics."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261106_0015"
down_revision: str | None = "20261106_0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("analytics_events", sa.Column("ip_hash", sa.String(length=64), nullable=True))
    op.create_index("ix_analytics_events_ip_hash", "analytics_events", ["ip_hash"])


def downgrade() -> None:
    op.drop_index("ix_analytics_events_ip_hash", table_name="analytics_events")
    op.drop_column("analytics_events", "ip_hash")
