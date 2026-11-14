from sqlalchemy.exc import OperationalError

from app.infrastructure import database


class _Connection:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.executed = False

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None

    def execute(self, _statement) -> None:
        if self.error:
            raise self.error
        self.executed = True


class _Engine:
    def __init__(self, connection: _Connection) -> None:
        self.connection = connection

    def connect(self) -> _Connection:
        return self.connection


def test_database_readiness_executes_a_query(monkeypatch) -> None:
    connection = _Connection()
    monkeypatch.setattr(database, "DATABASE_URL", "postgresql+psycopg://example")
    monkeypatch.setattr(database, "engine", _Engine(connection))

    assert database.is_database_reachable()
    assert connection.executed


def test_database_readiness_reports_database_errors(monkeypatch) -> None:
    error = OperationalError("SELECT 1", {}, RuntimeError("database unavailable"))
    monkeypatch.setattr(database, "DATABASE_URL", "postgresql+psycopg://example")
    monkeypatch.setattr(database, "engine", _Engine(_Connection(error)))

    assert not database.is_database_reachable()
