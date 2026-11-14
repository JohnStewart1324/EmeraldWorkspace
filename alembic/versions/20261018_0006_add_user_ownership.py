"""Scope all portfolio and import records to their authenticated owner."""

from alembic import op
from app.infrastructure.ownership_migration import upgrade_ownership

revision = "20261018_0006"
down_revision = "20261018_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    upgrade_ownership(op.get_bind(), op)


def downgrade() -> None:
    raise RuntimeError("Ownership cannot be removed safely from a multi-user database.")
