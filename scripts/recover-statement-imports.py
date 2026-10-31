"""Back up/migrate a local database and retry only failed statement imports.

Without --apply, all database changes are made to a temporary SQLite copy.
"""

import argparse
from contextlib import closing
from datetime import UTC, datetime
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from sqlalchemy import create_engine, func, select
from sqlalchemy.pool import NullPool

from app.application.import_inbox_service import ImportInboxService
from app.infrastructure.models import (
    CheckingStatementModel,
    ImportFileModel,
    InvestmentTransactionModel,
)
from app.infrastructure.ownership_migration import OWNED_TABLES, migrate_local_sqlite
from app.infrastructure.user_session import UserSession


def recover(database: Path, directory: Path, files: list[str]) -> None:
    with closing(sqlite3.connect(database)) as connection:
        before = {
            table: connection.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            for table in OWNED_TABLES
        }
    engine = create_engine(
        f"sqlite+pysqlite:///{database.as_posix()}", poolclass=NullPool
    )
    backup = migrate_local_sqlite(engine)
    if backup:
        print(f"Pre-migration backup: {backup}")
    with closing(sqlite3.connect(database)) as connection:
        after = {
            table: connection.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            for table in OWNED_TABLES
        }
    if before != after:
        raise RuntimeError("Migration changed row counts; recovery stopped.")
    with UserSession(engine, autoflush=False) as session:
        failed = list(
            session.scalars(
                select(ImportFileModel).where(
                    ImportFileModel.status == "error",
                    ImportFileModel.file_name.in_(files),
                )
            )
        )
        for record in failed:
            original = Path(record.file_path).resolve()
            if original.parent != directory.resolve():
                raise RuntimeError(
                    "Failed file is outside the specified import directory."
                )
            result = ImportInboxService(session).scan(
                str(directory), retry_failed=True, only_file_id=record.id
            )
            if result.files_processed != 1:
                raise RuntimeError(f"Retry did not succeed for {record.file_name}.")
            print(f"Recovered {record.file_name}: {result.transactions} transactions")
        statements = list(session.scalars(select(CheckingStatementModel)))
        for statement in statements:
            count, net = session.execute(
                select(
                    func.count(InvestmentTransactionModel.id),
                    func.coalesce(func.sum(InvestmentTransactionModel.amount), 0),
                ).where(
                    InvestmentTransactionModel.account_id == statement.account_id,
                    InvestmentTransactionModel.trade_date >= statement.period_start,
                    InvestmentTransactionModel.trade_date <= statement.period_end,
                )
            ).one()
            if (
                count != statement.transaction_count
                or net != statement.transaction_net
                or net != statement.ending_balance - statement.beginning_balance
            ):
                raise RuntimeError(
                    f"Reconciliation failed for {statement.source_file_name}."
                )
        print(
            f"Verified all {len(statements)} statements against stored transactions and balances."
        )
    engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--files", nargs="+", required=True)
    args = parser.parse_args()
    database = args.database.resolve(strict=True)
    directory = args.directory.resolve(strict=True)
    if args.apply:
        backup = database.with_name(
            f"{database.name}.pre-recovery-{datetime.now(UTC):%Y%m%dT%H%M%S%fZ}.bak"
        )
        with (
            closing(sqlite3.connect(database)) as source,
            closing(sqlite3.connect(backup)) as target,
        ):
            source.backup(target)
        print(f"Pre-recovery backup: {backup}")
        recover(database, directory, args.files)
    else:
        with tempfile.TemporaryDirectory(prefix="statement-recovery-") as temp:
            copied = Path(temp) / database.name
            with (
                closing(sqlite3.connect(database)) as source,
                closing(sqlite3.connect(copied)) as target,
            ):
                source.backup(target)
            recover(copied, directory, args.files)
            print("Dry run only: original database was not modified.")


if __name__ == "__main__":
    main()
