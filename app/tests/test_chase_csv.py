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


def test_parse_chase_csv_sets_the_account_current_balance() -> None:
    result = parse_chase_csv(CHASE_CSV, file_name="chase_january.csv")

    # The latest running balance becomes the account's current balance, so
    # imported checking accounts do not display $0.
    assert result.accounts[0].balance_current == Decimal("1743.40")
    assert result.holdings[0].market_value == Decimal("1743.40")


def test_chase_savings_export_is_typed_as_savings() -> None:
    content = (
        "Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number,Account Name\n"
        "01/03/2026,Online Transfer from CHK ...5498,Credit,400.00,5400.00,,000000218821,Chase Savings\n"
        "01/31/2026,Interest Payment,Credit,17.12,5417.12,,000000218821,Chase Savings\n"
    )
    result = parse_chase_csv(content, file_name="Chase8821_Activity.csv")

    assert result.accounts[0].account_type == "savings"
    assert result.accounts[0].balance_current == Decimal("5417.12")


def test_chase_checking_export_stays_checking() -> None:
    result = parse_chase_csv(CHASE_CSV, file_name="chase_january.csv")
    assert result.accounts[0].account_type == "checking"


def test_current_balance_is_the_last_transaction_of_the_latest_day() -> None:
    oldest_first = (
        "Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number\n"
        "01/05/2026,Payroll,Credit,2000.00,3000.00,,0000007580\n"
        "01/06/2026,Coffee,Debit,-5.00,2995.00,,0000007580\n"
        "01/06/2026,Groceries,Debit,-95.00,2900.00,,0000007580\n"
        "01/06/2026,Gas,Debit,-40.00,2860.00,,0000007580\n"
    )
    newest_first = (
        "Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number\n"
        "01/06/2026,Gas,Debit,-40.00,2860.00,,0000007580\n"
        "01/06/2026,Groceries,Debit,-95.00,2900.00,,0000007580\n"
        "01/06/2026,Coffee,Debit,-5.00,2995.00,,0000007580\n"
        "01/05/2026,Payroll,Credit,2000.00,3000.00,,0000007580\n"
    )
    for content in (oldest_first, newest_first):
        result = parse_chase_csv(content, file_name="chase.csv")
        assert result.accounts[0].balance_current == Decimal("2860.00")
