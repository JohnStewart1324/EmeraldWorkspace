"""Record when each user last signed in, for the admin dashboard."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261118_0029"
down_revision: str | None = "20261118_0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "user_logins",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("first_login_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("login_count", sa.Integer(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("owner_id"),
    )
    op.create_index("ix_user_logins_last_login_at", "user_logins", ["last_login_at"])


def downgrade() -> None:
    op.drop_index("ix_user_logins_last_login_at", table_name="user_logins")
    op.drop_table("user_logins")
