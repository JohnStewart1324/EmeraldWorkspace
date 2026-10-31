from sqlalchemy import create_engine, inspect, text

from app.core.authentication import LOCAL_OWNER_ID
from app.infrastructure.ownership_migration import migrate_local_sqlite


def test_existing_sqlite_data_is_backed_up_and_receives_local_ownership(tmp_path):
    database = tmp_path / "legacy.sqlite3"
    engine = create_engine(f"sqlite+pysqlite:///{database.as_posix()}")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE accounts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, "
            "provider_account_id TEXT NOT NULL, "
            "CONSTRAINT uq_accounts_provider_account UNIQUE (provider, provider_account_id))"
        )
        connection.exec_driver_sql("INSERT INTO accounts VALUES ('one', 'chase_import', '1234')")
    backup = migrate_local_sqlite(engine)
    assert backup is not None and backup.exists()
    with engine.begin() as connection:
        assert connection.scalar(text("SELECT owner_id FROM accounts")) == LOCAL_OWNER_ID
        connection.exec_driver_sql(
            "INSERT INTO accounts VALUES ('two', 'chase_import', '1234', 'bob')"
        )
        assert connection.scalar(text("SELECT COUNT(*) FROM accounts")) == 2
    constraints = inspect(engine).get_unique_constraints("accounts")
    assert constraints[0]["column_names"] == ["owner_id", "provider", "provider_account_id"]
    assert migrate_local_sqlite(engine) is None
