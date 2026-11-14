"""Track asynchronous Plaid sync jobs."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261109_0023"
down_revision: str | None = "20261107_0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "plaid_sync_jobs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
        sa.Column("refresh_requested", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("full_history", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("accounts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("securities", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("holdings", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("transactions", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("warning", sa.Text(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("consent_required_connections", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_plaid_sync_jobs_owner_id", "plaid_sync_jobs", ["owner_id"])
    op.create_index("ix_plaid_sync_jobs_status", "plaid_sync_jobs", ["status"])
    op.create_index("ix_plaid_sync_jobs_created_at", "plaid_sync_jobs", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_plaid_sync_jobs_created_at", table_name="plaid_sync_jobs")
    op.drop_index("ix_plaid_sync_jobs_status", table_name="plaid_sync_jobs")
    op.drop_index("ix_plaid_sync_jobs_owner_id", table_name="plaid_sync_jobs")
    op.drop_table("plaid_sync_jobs")
