from decimal import Decimal

import pytest

from app.application.csv_parser import CsvImportKind, parse_csv_import


@pytest.mark.parametrize(
    ("name", "institution"),
    [
        ("schwab_positions.csv", "Charles Schwab"),
        ("vanguard_positions.csv", "Vanguard"),
        ("etrade_positions.csv", "E*TRADE"),
    ],
)
def test_supported_brokerage_position_csv(name: str, institution: str) -> None:
    parsed = parse_csv_import(
        name,
        f"{institution},Account,Symbol,Description,Quantity,Price,Market Value\n"
        f"{institution},1234,ABC,Example Fund,2,10.50,21.00\n",
    )
    assert parsed.kind == CsvImportKind.INSTITUTION_CSV
    assert parsed.result.accounts[0].institution_name == institution
    assert parsed.result.holdings[0].market_value == Decimal("21.00")


@pytest.mark.parametrize("institution", ["Bank of America", "Wells Fargo", "Capital One"])
def test_supported_bank_transaction_csv(institution: str) -> None:
    parsed = parse_csv_import(
        f"{institution.lower().replace(' ', '-')}.csv",
        "Date,Description,Amount\n01/05/2026,Coffee,-5.25\n",
    )
    assert parsed.kind == CsvImportKind.INSTITUTION_CSV
    assert parsed.result.accounts[0].institution_name == institution
    assert parsed.result.transactions[0].amount == Decimal("-5.25")
