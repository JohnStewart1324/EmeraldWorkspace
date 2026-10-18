from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.csv_import_service import CsvImportService
from app.infrastructure.database import Base
from app.infrastructure.repositories import SQLAlchemyAccountRepository, SQLAlchemyCsvImportRepository

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "fidelity_positions_example.csv"


def test_positions_import_replaces_stale_accounts() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)

    content = FIXTURE.read_text(encoding="utf-8")
    with session_factory() as session:
        service = CsvImportService(SQLAlchemyCsvImportRepository(session))
        service.import_files([("positions.csv", content)])

    single_account_csv = """Account Number,Account Name,Symbol,Description,Quantity,Last Price,Last Price Change,Current Value,Today's Gain/Loss Dollar,Today's Gain/Loss Percent,Total Gain/Loss Dollar,Total Gain/Loss Percent,Percent Of Account,Cost Basis,Cost Basis Per Share,Type
X9999999,INDIVIDUAL,VTI,Vanguard Total Stock Market ETF,10,$250.00,+$1.00,$2500.00,+$10.00,+0.40%,+$100.00,+4.00%,100.00%,$2400.00,$240.00,ETF
"""
    with session_factory() as session:
        service = CsvImportService(SQLAlchemyCsvImportRepository(session))
        service.import_files([("positions.csv", single_account_csv)])

        accounts = SQLAlchemyAccountRepository(session).list_accounts()
        assert len(accounts) == 1
        assert accounts[0].provider_account_id == "X9999999"

        visible = SQLAlchemyAccountRepository(session).list_accounts_in_latest_snapshot()
        assert len(visible) == 1
        assert visible[0].provider_account_id == "X9999999"
