from collections.abc import Generator
import logging
import time
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, Session

from app.core.config import get_settings


logger = logging.getLogger(__name__)
# Any constant works: it names the lock every server process takes while
# migrating, so several processes or machines never migrate at the same time.
MIGRATION_LOCK_ID = 727_010_031


class Base(DeclarativeBase):
    pass


settings = get_settings()
DATABASE_URL = settings.resolved_database_url


def _connect_args(database_url: str) -> dict[str, int | bool]:
    if database_url.startswith("postgresql"):
        return {"connect_timeout": 2}
    if database_url.startswith("sqlite"):
        return {"check_same_thread": False}
    return {}


engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    connect_args=_connect_args(DATABASE_URL),
)


def _user_session(*args, **kwargs):
    # Import after Base is defined, so model definitions can import it safely.
    from app.infrastructure.user_session import UserSession

    return UserSession(*args, **kwargs)


def SessionLocal(owner_id: str = "local-desktop-user") -> Session:
    return _user_session(bind=engine, autoflush=False, owner_id=owner_id)


def get_session(owner_id: str = "local-desktop-user") -> Generator[Session, None, None]:
    session = SessionLocal(owner_id)
    try:
        yield session
    finally:
        session.close()


def init_database() -> None:
    from app.infrastructure import models  # noqa: F401

    if DATABASE_URL.startswith("sqlite"):
        database_path = make_url(DATABASE_URL).database
        if database_path and database_path != ":memory:":
            from pathlib import Path

            Path(database_path).parent.mkdir(parents=True, exist_ok=True)
    from app.infrastructure.ownership_migration import migrate_local_sqlite

    migrate_local_sqlite(engine)
    if settings.app_env == "production" and DATABASE_URL.startswith("postgresql"):
        _run_postgres_migrations()
    else:
        Base.metadata.create_all(bind=engine)


def _run_postgres_migrations() -> None:
    """Apply or baseline Alembic migrations before serving production traffic."""
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect

    project_root = Path(__file__).resolve().parents[2]
    config = Config(str(project_root / "alembic.ini"))
    config.set_main_option("script_location", str(project_root / "alembic"))
    config.set_main_option(
        "sqlalchemy.url", DATABASE_URL.replace("%", "%%")
    )

    with engine.connect() as lock_connection:
        lock_connection.execute(text("SELECT pg_advisory_lock(:id)"), {"id": MIGRATION_LOCK_ID})
        try:
            tables = set(inspect(engine).get_table_names())
            if "alembic_version" not in tables and "accounts" in tables:
                # The initial RDS schema predates Alembic and already contains the
                # application tables. Establish that schema as the migration baseline.
                command.stamp(config, "head")
            else:
                command.upgrade(config, "head")
        finally:
            lock_connection.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": MIGRATION_LOCK_ID})


def is_database_reachable() -> bool:
    if not DATABASE_URL.startswith("postgresql"):
        return True

    # One quick retry: a stale pooled connection or a brief hiccup should not
    # show the user an error. Log the reason so real outages can be diagnosed.
    for attempt in range(2):
        try:
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
                return True
        except SQLAlchemyError as exc:
            logger.warning("Database check failed (attempt %s): %s", attempt + 1, exc.__class__.__name__, exc_info=attempt == 1)
            if attempt == 0:
                time.sleep(0.2)
    return False
