"""Ownership upgrade shared by Alembic and existing local SQLite installations."""

import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import Column, String, inspect, text

from app.core.authentication import LOCAL_OWNER_ID

OWNED_TABLES = (
    "integration_connections",
    "accounts",
    "securities",
    "holdings",
    "investment_transactions",
    "checking_statements",
    "import_files",
)


def upgrade_ownership(connection, operations=None) -> None:
    operations = operations or Operations(MigrationContext.configure(connection))
    for table_name in OWNED_TABLES:
        inspector = inspect(connection)
        if table_name not in inspector.get_table_names():
            continue
        if "owner_id" in {column["name"] for column in inspector.get_columns(table_name)}:
            continue
        constraints = inspector.get_unique_constraints(table_name)
        with operations.batch_alter_table(table_name) as batch:
            batch.add_column(
                Column(
                    "owner_id",
                    String(128),
                    nullable=False,
                    server_default=text(f"'{LOCAL_OWNER_ID}'"),
                )
            )
            batch.create_index(f"ix_{table_name}_owner_id", ["owner_id"])
            for constraint in constraints:
                if constraint["name"]:
                    batch.drop_constraint(constraint["name"], type_="unique")
                    batch.create_unique_constraint(
                        constraint["name"], ["owner_id", *constraint["column_names"]]
                    )


def ensure_import_storage_key(connection) -> None:
    inspector = inspect(connection)
    if "import_files" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("import_files")}
    if "storage_key" in columns:
        return
    connection.execute(text("ALTER TABLE import_files ADD COLUMN storage_key VARCHAR(1024)"))
    connection.execute(
        text("CREATE INDEX IF NOT EXISTS ix_import_files_storage_key ON import_files (storage_key)")
    )
    connection.execute(
        text(
            "UPDATE import_files SET storage_key = file_path "
            "WHERE storage_key IS NULL AND file_path IS NOT NULL"
        )
    )


def ensure_analytics_source(connection) -> None:
    """Local SQLite copy of Alembic 20261130_0032: where a visit came from."""
    inspector = inspect(connection)
    if "analytics_events" not in inspector.get_table_names():
        return
    if "source" in {column["name"] for column in inspector.get_columns("analytics_events")}:
        return
    connection.execute(text("ALTER TABLE analytics_events ADD COLUMN source VARCHAR(80)"))
    connection.execute(
        text("CREATE INDEX IF NOT EXISTS ix_analytics_events_source ON analytics_events (source)")
    )


def migrate_local_sqlite(engine) -> Path | None:
    """Preserve pre-user data as local-only; never assign it to a hosted identity."""
    inspector = inspect(engine)
    needs_upgrade = any(
        table in inspector.get_table_names()
        and "owner_id" not in {column["name"] for column in inspector.get_columns(table)}
        for table in OWNED_TABLES
    )
    backup_path = None
    if needs_upgrade:
        if engine.dialect.name != "sqlite":
            raise RuntimeError(
                "Database schema is outdated. Run alembic upgrade head before starting."
            )
        database = engine.url.database
        if database and database != ":memory:":
            path = Path(database).resolve()
            backup_path = path.with_name(
                f"{path.name}.pre-ownership-{datetime.now(UTC):%Y%m%dT%H%M%S%fZ}.bak"
            )
            with (
                closing(sqlite3.connect(str(path))) as source,
                closing(sqlite3.connect(str(backup_path))) as target,
            ):
                source.backup(target)
        with engine.begin() as connection:
            upgrade_ownership(connection)
    with engine.begin() as connection:
        if engine.dialect.name == "sqlite":
            ensure_import_storage_key(connection)
            ensure_analytics_source(connection)
    return backup_path
