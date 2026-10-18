import socket
from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


settings = get_settings()


def _connect_args(database_url: str) -> dict[str, int]:
    if database_url.startswith("postgresql"):
        return {"connect_timeout": 2}
    return {}


engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    connect_args=_connect_args(settings.database_url),
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def get_session() -> Generator[Session, None, None]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def init_database() -> None:
    from app.infrastructure import models  # noqa: F401

    Base.metadata.create_all(bind=engine)


def is_database_reachable(timeout_seconds: float = 0.35) -> bool:
    url = make_url(settings.database_url)
    if not url.get_backend_name().startswith("postgresql"):
        return True

    host = url.host or "127.0.0.1"
    port = url.port or 5432
    try:
        with socket.create_connection((host, port), timeout=timeout_seconds):
            return True
    except OSError:
        return False
