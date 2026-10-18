from decimal import Decimal

from app.application.chase_csv import (
    detect_chase_csv,
    extract_chase_date_range,
    parse_chase_csv,
)
from app.application.csv_parser import CsvImportKind, parse_csv_import

CHASE_CSV = """Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number
01/03/2026,Payroll Deposit,Credit,2500.00,3200.15,,0000007580
01/05/2026,Coffee Shop,Debit,-6.75,3193.40,,0000007580
01/06/2026,Rent Payment,Debit,-1450.00,1743.40,1021,0000007580
"""


def test_detect_chase_csv() -> None:
    assert detect_chase_csv(CHASE_CSV) is True


def test_extract_chase_date_range() -> None:
    sort_at, imported_at = extract_chase_date_range(CHASE_CSV)

    assert sort_at.date().isoformat() == "2026-01-03"
    assert imported_at.date().isoformat() == "2026-01-06"


def test_parse_chase_csv_creates_cash_holding_and_transactions() -> None:
    result = parse_chase_csv(CHASE_CSV, file_name="chase_january.csv")

    assert len(result.accounts) == 1
    assert result.accounts[0].account_type == "checking"
    assert result.accounts[0].institution_name == "Chase"
    assert len(result.transactions) == 3
    assert result.transactions[0].trade_date.isoformat() == "2026-01-03"
    assert result.transactions[-1].amount == Decimal("-1450.00")
    assert len(result.holdings) == 1
    assert result.holdings[0].provider_security_id.endswith(":cash")
    assert result.holdings[0].market_value == Decimal("1743.40")
    assert result.holdings[0].as_of.date().isoformat() == "2026-01-06"


def test_parse_csv_import_classifies_chase_csv() -> None:
    parsed = parse_csv_import("chase_january.csv", CHASE_CSV)

    assert parsed.kind == CsvImportKind.CHASE_CHECKING
    assert parsed.provider == "chase_import"
