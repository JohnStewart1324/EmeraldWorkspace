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


def test_iq_credit_union_transaction_export_uses_running_balance() -> None:
    content = (
        "Account Number,Date,Description,Debit,Credit,Balance\n"
        "987654,01/05/2026,Coffee,5.25,,994.75\n"
        "987654,01/06/2026,Payroll,,1500.00,2494.75\n"
    )

    parsed = parse_csv_import("iq-credit-union-export.csv", content)

    assert parsed.kind == CsvImportKind.INSTITUTION_CSV
    assert parsed.result.accounts[0].institution_name == "IQ Credit Union"
    assert parsed.result.accounts[0].balance_current == Decimal("2494.75")
    assert [item.amount for item in parsed.result.transactions] == [Decimal("-5.25"), Decimal("1500")]
    assert parsed.result.holdings[0].market_value == Decimal("2494.75")


def test_iq_credit_union_export_handles_descending_rows_and_parenthesized_debits() -> None:
    content = (
        "Account Number,Date,Description,Debit,Credit,Balance\n"
        "987654,01/06/2026,Payroll,,1500.00,2494.75\n"
        "987654,01/05/2026,Coffee,(5.25),,994.75\n"
    )

    parsed = parse_csv_import("IQCU_Transactions.csv", content)

    assert parsed.result.accounts[0].balance_current == Decimal("2494.75")
    assert [item.amount for item in parsed.result.transactions] == [
        Decimal("-5.25"),
        Decimal("1500"),
    ]


def test_iq_transaction_layout_wins_when_export_contains_position_like_headers() -> None:
    content = (
        "Account Number,Date,Description,Amount,Balance,Symbol,Quantity,Value\n"
        "987654,01/06/2026,Payroll,1500.00,2494.75,,,\n"
    )

    parsed = parse_csv_import("iq-credit-union.csv", content)

    assert parsed.result.accounts[0].account_type == "checking"
    assert len(parsed.result.transactions) == 1


def test_iq_export_accepts_preamble_alternate_headers_and_credit_card_type() -> None:
    content = (
        "IQ Credit Union Account Activity\n"
        "Exported 11/06/2026\n"
        "Posting Date,Transaction Description,Debit Amount,Credit Amount,Running Balance,Account No,Account Type\n"
        "11/05/2026,Monthly card charge,42.15,,112.85,123456,Credit Card\n"
        "11/06/2026,Payment received,,100.00,12.85,123456,Credit Card\n"
    )

    parsed = parse_csv_import("account-activity.csv", content)

    assert parsed.kind == CsvImportKind.INSTITUTION_CSV
    assert parsed.result.accounts[0].institution_name == "IQ Credit Union"
    assert parsed.result.accounts[0].account_type == "credit_card"
    assert parsed.result.accounts[0].balance_current == Decimal("12.85")
    assert [item.amount for item in parsed.result.transactions] == [Decimal("-42.15"), Decimal("100")]


def test_iq_generic_exported_transactions_filename_is_not_routed_to_chase() -> None:
    content = (
        "Posting Date,Description,Amount,Balance\n"
        "11/05/2026,Monthly card charge,-42.15,112.85\n"
        "11/06/2026,Payment received,100.00,212.85\n"
    )

    parsed = parse_csv_import("ExportedTransactions (2).csv", content)

    assert parsed.kind == CsvImportKind.INSTITUTION_CSV
    assert parsed.result.accounts[0].institution_name == "IQ Credit Union"
    assert parsed.result.accounts[0].account_type == "checking"
    assert [item.amount for item in parsed.result.transactions] == [Decimal("-42.15"), Decimal("100")]


def test_explicit_institution_selection_overrides_generic_filename_detection() -> None:
    content = (
        "Posting Date,Description,Amount,Balance\n"
        "11/05/2026,Monthly card charge,-42.15,112.85\n"
        "11/06/2026,Payment received,100.00,212.85\n"
    )

    parsed = parse_csv_import(
        "statement.csv",
        content,
        institution_name="IQ Credit Union",
    )

    assert parsed.result.accounts[0].institution_name == "IQ Credit Union"
    assert [item.amount for item in parsed.result.transactions] == [Decimal("-42.15"), Decimal("100")]
